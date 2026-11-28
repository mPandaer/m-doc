import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { gzipSync } from 'node:zlib';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { testConfig } from './helpers';

const body = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: '你好 world' }] }],
};

function makeApp(overrides = {}) {
  const config = testConfig(overrides);
  const db = openDb(config.dataDir);
  const app = buildApp({ config, db, storage: new LocalStorage(config.dataDir) });
  app.db
    .prepare(
      "insert into nodes (id,parent_id,kind,title,sort_order,created_at,updated_at) values ('doc1',null,'doc','Doc',0,1,1)"
    )
    .run();
  app.db
    .prepare(
      "insert into nodes (id,parent_id,kind,title,sort_order,created_at,updated_at) values ('folder1',null,'folder','Folder',0,1,1)"
    )
    .run();
  return app;
}

async function login(app: FastifyInstance): Promise<{ m_doc_session: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { password: 'test-password' },
  });
  expect(res.statusCode).toBe(200);
  return { m_doc_session: res.cookies[0]!.value };
}

describe('content', () => {
  let app: ReturnType<typeof makeApp>;
  let auth: { m_doc_session: string };

  beforeEach(async () => {
    app = makeApp();
    auth = await login(app);
  });

  it('saves and reads document content', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/nodes/doc1/content',
      payload: { content: body, baseUpdatedAt: 1 },
      cookies: auth,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().updatedAt).toBeGreaterThan(1);

    const read = await app.inject({ url: '/api/nodes/doc1', cookies: auth });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual(
      expect.objectContaining({
        id: 'doc1',
        parentId: null,
        kind: 'doc',
        title: 'Doc',
        content: body,
        schemaVersion: 1,
      })
    );
    expect(read.json().updatedAt).toBe(saved.json().updatedAt);
  });

  it('reads folders without content', async () => {
    const read = await app.inject({ url: '/api/nodes/folder1', cookies: auth });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual(
      expect.objectContaining({
        id: 'folder1',
        kind: 'folder',
        content: null,
        schemaVersion: 0,
        boards: [],
      })
    );
  });

  it('accepts a gzip request body', async () => {
    const payload = gzipSync(Buffer.from(JSON.stringify({ content: body, baseUpdatedAt: 1 })));
    const res = await app.inject({
      method: 'PUT',
      url: '/api/nodes/doc1/content',
      payload,
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects a decompressed body above the cap', async () => {
    const small = makeApp({ maxContentBytes: 50 });
    const smallAuth = await login(small);
    const payload = gzipSync(Buffer.from(JSON.stringify({ content: body, baseUpdatedAt: 1 })));
    const res = await small.inject({
      method: 'PUT',
      url: '/api/nodes/doc1/content',
      payload,
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      cookies: smallAuth,
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error).toEqual({
      code: 'CONTENT_TOO_LARGE',
      message: '文档内容超过 5MB，请拆分',
    });
  });

  it('returns 409 when baseUpdatedAt is stale', async () => {
    const first = await app.inject({
      method: 'PUT',
      url: '/api/nodes/doc1/content',
      payload: { content: body, baseUpdatedAt: 1 },
      cookies: auth,
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: 'PUT',
      url: '/api/nodes/doc1/content',
      payload: { content: body, baseUpdatedAt: first.json().updatedAt - 1 },
      cookies: auth,
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toEqual({
      code: 'CONFLICT',
      message: '另一个标签页已更新',
      currentUpdatedAt: first.json().updatedAt,
    });
  });

  it('keeps the no-content baseline stable across a rename', async () => {
    const patched = await app.inject({
      method: 'PATCH',
      url: '/api/nodes/doc1',
      payload: { title: '改名' },
      cookies: auth,
    });
    expect(patched.statusCode).toBe(200);

    const read = await app.inject({ url: '/api/nodes/doc1', cookies: auth });
    expect(read.json().updatedAt).toBe(1);

    const first = await app.inject({
      method: 'PUT',
      url: '/api/nodes/doc1/content',
      payload: { content: body, baseUpdatedAt: read.json().updatedAt },
      cookies: auth,
    });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: 'PUT',
      url: '/api/nodes/doc1/content',
      payload: { content: body, baseUpdatedAt: first.json().updatedAt },
      cookies: auth,
    });
    expect(second.statusCode).toBe(200);
  });

  it('rejects content writes to folders', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/nodes/folder1/content',
      payload: { content: body },
      cookies: auth,
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 for an unknown node', async () => {
    const read = await app.inject({ url: '/api/nodes/missing', cookies: auth });
    expect(read.statusCode).toBe(404);
    const write = await app.inject({
      method: 'PUT',
      url: '/api/nodes/missing/content',
      payload: { content: body },
      cookies: auth,
    });
    expect(write.statusCode).toBe(404);
  });
});
