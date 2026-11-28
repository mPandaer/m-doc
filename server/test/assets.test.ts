import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import FormData from 'form-data';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { testConfig } from './helpers';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000154a24f6f0000000049454e44ae426082',
  'hex'
);

function makeApp(overrides = {}) {
  const config = testConfig(overrides);
  const db = openDb(config.dataDir);
  return buildApp({ config, db, storage: new LocalStorage(config.dataDir) });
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

function uploadForm(data: Buffer, filename: string, contentType: string) {
  const form = new FormData();
  form.append('file', data, { filename, contentType });
  return { payload: form.getBuffer(), headers: form.getHeaders() };
}

function insertDoc(app: FastifyInstance) {
  app.db
    .prepare(
      "insert into nodes (id,parent_id,kind,title,sort_order,created_at,updated_at) values ('doc1',null,'doc','Doc',0,1,1)"
    )
    .run();
}

describe('assets', () => {
  let app: ReturnType<typeof makeApp>;
  let auth: { m_doc_session: string };

  beforeEach(async () => {
    app = makeApp();
    insertDoc(app);
    auth = await login(app);
  });

  it('uploads and serves a PNG', async () => {
    const form = uploadForm(PNG, 'a.png', 'image/png');
    const up = await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/assets',
      payload: form.payload,
      headers: form.headers,
      cookies: auth,
    });
    expect(up.statusCode).toBe(200);
    const { id, url } = up.json();
    expect(url).toBe(`/api/assets/${id}`);

    const res = await app.inject({ url: `/api/assets/${id}`, cookies: auth });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-length']).toBe(String(PNG.length));
    expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(res.rawPayload.equals(PNG)).toBe(true);
  });

  it('requires a session', async () => {
    const form = uploadForm(PNG, 'a.png', 'image/png');
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/assets',
      payload: form.payload,
      headers: form.headers,
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects SVG', async () => {
    const form = uploadForm(Buffer.from('<svg/>'), 'x.svg', 'image/svg+xml');
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/assets',
      payload: form.payload,
      headers: form.headers,
      cookies: auth,
    });
    expect(res.statusCode).toBe(415);
    expect(app.db.prepare('select count(*) as n from assets').get()).toEqual({ n: 0 });
  });

  it('rejects an image above the configured limit', async () => {
    const limited = makeApp({ maxImageBytes: 4 });
    insertDoc(limited);
    const limitedAuth = await login(limited);
    const form = uploadForm(Buffer.from('12345'), 'a.png', 'image/png');
    const res = await limited.inject({
      method: 'POST',
      url: '/api/nodes/doc1/assets',
      payload: form.payload,
      headers: form.headers,
      cookies: limitedAuth,
    });
    expect(res.statusCode).toBe(413);
  });

  it('rejects a folder target', async () => {
    app.db
      .prepare(
        "insert into nodes (id,parent_id,kind,title,sort_order,created_at,updated_at) values ('folder1',null,'folder','Folder',0,1,1)"
      )
      .run();
    const form = uploadForm(PNG, 'a.png', 'image/png');
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes/folder1/assets',
      payload: form.payload,
      headers: form.headers,
      cookies: auth,
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 for an unknown asset', async () => {
    const res = await app.inject({ url: '/api/assets/missing', cookies: auth });
    expect(res.statusCode).toBe(404);
  });
});
