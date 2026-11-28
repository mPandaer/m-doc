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

function makeApp() {
  const config = testConfig();
  const db = openDb(config.dataDir);
  const app = buildApp({ config, db, storage: new LocalStorage(config.dataDir) });
  app.db.prepare("insert into nodes values ('doc1',null,'doc','A',0,1,1)").run();
  app.db.prepare("insert into nodes values ('doc2',null,'doc','B',0,1,1)").run();
  app.db.prepare("insert into nodes values ('folder1',null,'folder','F',0,1,1)").run();
  app.db.prepare("insert into boards values ('b1','doc1','Board','{\"elements\":[]}',1,1)").run();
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

describe('copy', () => {
  let app: ReturnType<typeof makeApp>;
  let auth: { m_doc_session: string };

  beforeEach(async () => {
    app = makeApp();
    auth = await login(app);
    await app.storage.put('board-files/b1/f1', PNG);
    app.db
      .prepare(
        "insert into board_files (file_id, board_id, mime, size, path, created_at) values ('f1','b1','image/png',?,'board-files/b1/f1',1)"
      )
      .run(PNG.length);
    await app.storage.put('thumbnails/b1.png', PNG);
    await app.storage.put('uploads/a1.png', PNG);
    app.db
      .prepare(
        "insert into assets values ('a1','doc1','a.png','image/png',?,'uploads/a1.png',1)"
      )
      .run(PNG.length);
  });

  it('returns the same board inside the same document', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: { targetNodeId: 'doc1' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe('b1');
    expect(app.db.prepare('select count(*) as n from boards').get()).toEqual({ n: 1 });
  });

  it('copies a board, its files, and its thumbnail into another document', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: { targetNodeId: 'doc2' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    const copy = res.json();
    expect(copy.id).not.toBe('b1');
    expect(copy.nodeId).toBe('doc2');
    expect(copy.name).toBe('Board');
    expect(copy.scene).toBe('{"elements":[]}');
    expect(await app.storage.exists(`board-files/${copy.id}/f1`)).toBe(true);
    expect(await app.storage.exists(`thumbnails/${copy.id}.png`)).toBe(true);

    expect(
      app.db
        .prepare('select file_id, board_id, mime, size, path from board_files where board_id = ?')
        .get(copy.id)
    ).toEqual({
      file_id: 'f1',
      board_id: copy.id,
      mime: 'image/png',
      size: PNG.length,
      path: `board-files/${copy.id}/f1`,
    });

    const file = await app.inject({
      url: `/api/boards/${copy.id}/files/f1`,
      cookies: auth,
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.rawPayload.equals(PNG)).toBe(true);

    const list = await app.inject({ url: `/api/boards/${copy.id}/files`, cookies: auth });
    expect(list.json()).toEqual([{ fileId: 'f1', mime: 'image/png', size: PNG.length }]);
  });

  it('keeps a copied board independent from its source', async () => {
    const copy = (
      await app.inject({
        method: 'POST',
        url: '/api/boards/b1/copy',
        payload: { targetNodeId: 'doc2' },
        cookies: auth,
      })
    ).json();

    const renamed = await app.inject({
      method: 'PUT',
      url: `/api/boards/${copy.id}`,
      payload: { name: 'Copy renamed' },
      cookies: auth,
    });
    expect(renamed.statusCode).toBe(200);
    const source = await app.inject({ url: '/api/boards/b1', cookies: auth });
    expect(source.json().name).toBe('Board');

    // Rewriting the source bytes must not change the copy.
    await app.storage.put('board-files/b1/f1', Buffer.from('source changed'));
    const copied = await app.inject({
      url: `/api/boards/${copy.id}/files/f1`,
      cookies: auth,
    });
    expect(copied.rawPayload.equals(PNG)).toBe(true);

    // Deleting the copy must leave the source and its file intact.
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/boards/${copy.id}`,
      cookies: auth,
    });
    expect(deleted.statusCode).toBe(204);
    expect((await app.inject({ url: '/api/boards/b1', cookies: auth })).statusCode).toBe(200);
    expect(await app.storage.exists('board-files/b1/f1')).toBe(true);
  });

  it('copies a board even when the source has no thumbnail', async () => {
    await app.storage.delete('thumbnails/b1.png');
    const res = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: { targetNodeId: 'doc2' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    const copy = res.json();
    expect(await app.storage.exists(`thumbnails/${copy.id}.png`)).toBe(false);
  });

  it('returns the app envelope when a source board file is missing', async () => {
    await app.storage.delete('board-files/b1/f1');
    const before = app.db.prepare('select count(*) as n from boards').get();
    const res = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: { targetNodeId: 'doc2' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: 'NOT_FOUND', message: '白板文件缺失' },
    });
    expect(app.db.prepare('select count(*) as n from boards').get()).toEqual(before);
    expect(app.db.prepare('select count(*) as n from board_files').get()).toEqual({ n: 1 });
  });

  it('rejects invalid board copy targets with the app envelope', async () => {
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/boards/missing/copy',
      payload: { targetNodeId: 'doc2' },
      cookies: auth,
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('NOT_FOUND');

    const missing = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: { targetNodeId: 'missing' },
      cookies: auth,
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe('INVALID_TARGET');

    const folder = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: { targetNodeId: 'folder1' },
      cookies: auth,
    });
    expect(folder.statusCode).toBe(400);
    expect(folder.json().error.code).toBe('INVALID_TARGET');

    const empty = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: {},
      cookies: auth,
    });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.code).toBe('INVALID_BODY');
  });

  it('returns the same asset inside the same document', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/assets/a1/copy',
      payload: { targetNodeId: 'doc1' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'a1', url: '/api/assets/a1' });
    expect(app.db.prepare('select count(*) as n from assets').get()).toEqual({ n: 1 });
  });

  it('copies an asset independently into another document', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/assets/a1/copy',
      payload: { targetNodeId: 'doc2' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    const copy = res.json();
    expect(copy.id).not.toBe('a1');
    expect(copy.url).toBe(`/api/assets/${copy.id}`);

    expect(
      app.db.prepare('select node_id, filename, mime, size, path from assets where id = ?').get(copy.id)
    ).toEqual({
      node_id: 'doc2',
      filename: 'a.png',
      mime: 'image/png',
      size: PNG.length,
      path: `uploads/${copy.id}.png`,
    });

    const file = await app.inject({ url: copy.url, cookies: auth });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.rawPayload.equals(PNG)).toBe(true);

    // Rewriting the source bytes must not change the copy.
    await app.storage.put('uploads/a1.png', Buffer.from('source changed'));
    const copied = await app.inject({ url: copy.url, cookies: auth });
    expect(copied.rawPayload.equals(PNG)).toBe(true);
  });

  it('rejects invalid asset copy targets with the app envelope', async () => {
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/assets/missing/copy',
      payload: { targetNodeId: 'doc2' },
      cookies: auth,
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('NOT_FOUND');

    const missing = await app.inject({
      method: 'POST',
      url: '/api/assets/a1/copy',
      payload: { targetNodeId: 'missing' },
      cookies: auth,
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe('INVALID_TARGET');

    const folder = await app.inject({
      method: 'POST',
      url: '/api/assets/a1/copy',
      payload: { targetNodeId: 'folder1' },
      cookies: auth,
    });
    expect(folder.statusCode).toBe(400);
    expect(folder.json().error.code).toBe('INVALID_TARGET');

    const empty = await app.inject({
      method: 'POST',
      url: '/api/assets/a1/copy',
      payload: {},
      cookies: auth,
    });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.code).toBe('INVALID_BODY');
  });

  it('requires a session', async () => {
    const board = await app.inject({
      method: 'POST',
      url: '/api/boards/b1/copy',
      payload: { targetNodeId: 'doc2' },
    });
    expect(board.statusCode).toBe(401);
    const asset = await app.inject({
      method: 'POST',
      url: '/api/assets/a1/copy',
      payload: { targetNodeId: 'doc2' },
    });
    expect(asset.statusCode).toBe(401);
  });
});
