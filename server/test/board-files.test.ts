import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { testConfig } from './helpers';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489',
  'hex'
);

type ConfigOverrides = Parameters<typeof testConfig>[0];

function makeApp(overrides: ConfigOverrides = {}) {
  const config = testConfig(overrides);
  const db = openDb(config.dataDir);
  const app = buildApp({ config, db, storage: new LocalStorage(config.dataDir) });
  app.db.prepare("insert into nodes values ('doc1',null,'doc','Doc',0,1,1)").run();
  app.db.prepare("insert into boards values ('b1','doc1','B','{}',1,1)").run();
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

describe('board files', () => {
  let app: ReturnType<typeof makeApp>;
  let auth: { m_doc_session: string };

  beforeEach(async () => {
    app = makeApp();
    auth = await login(app);
  });

  it('stores, lists, and serves a board image', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/boards/b1/files/f1',
      payload: PNG,
      headers: { 'content-type': 'image/png' },
      cookies: auth,
    });
    expect(put.statusCode).toBe(204);
    const list = await app.inject({ url: '/api/boards/b1/files', cookies: auth });
    expect(list.json()).toEqual([{ fileId: 'f1', mime: 'image/png', size: PNG.length }]);
    const got = await app.inject({ url: '/api/boards/b1/files/f1', cookies: auth });
    expect(got.rawPayload.equals(PNG)).toBe(true);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects SVG board images', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/boards/b1/files/s1',
      payload: Buffer.from('<svg/>'),
      headers: { 'content-type': 'image/svg+xml' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(415);
  });

  it('rejects board images over the per-file cap with the app envelope', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/boards/b1/files/big',
      payload: Buffer.alloc(10 * 1024 * 1024 + 1),
      headers: { 'content-type': 'image/png' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({
      error: { code: 'PAYLOAD_TOO_LARGE', message: '文件超过大小限制' },
    });
  });

  it('rejects an unregistered content type with the app envelope', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/boards/b1/files/f1',
      payload: Buffer.from('x'),
      headers: { 'content-type': 'application/octet-stream' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(415);
    expect(res.json()).toEqual({
      error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '不支持的文件类型' },
    });
  });

  it('enforces the per-board total size cap', async () => {
    const small = makeApp({ maxBoardFilesBytes: 10 });
    const smallAuth = await login(small);
    const res = await small.inject({
      method: 'PUT',
      url: '/api/boards/b1/files/f1',
      payload: Buffer.alloc(20),
      headers: { 'content-type': 'image/png' },
      cookies: smallAuth,
    });
    expect(res.statusCode).toBe(413);
  });

  it('stores and serves a thumbnail with ETag', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/boards/b1/thumbnail',
      payload: PNG,
      headers: { 'content-type': 'image/png' },
      cookies: auth,
    });
    expect(put.statusCode).toBe(204);
    const got = await app.inject({ url: '/api/boards/b1/thumbnail', cookies: auth });
    expect(got.statusCode).toBe(200);
    expect(got.headers.etag).toBeTruthy();
  });

  it('returns 304 when the thumbnail ETag matches', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/boards/b1/thumbnail',
      payload: PNG,
      headers: { 'content-type': 'image/png' },
      cookies: auth,
    });
    const first = await app.inject({ url: '/api/boards/b1/thumbnail', cookies: auth });
    const second = await app.inject({
      url: '/api/boards/b1/thumbnail',
      cookies: auth,
      headers: { 'if-none-match': first.headers.etag as string },
    });
    expect(second.statusCode).toBe(304);
  });
});
