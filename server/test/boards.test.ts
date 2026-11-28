import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { testConfig } from './helpers';

const DEFAULT_SCENE = '{"type":"excalidraw","elements":[],"appState":{}}';

function makeApp() {
  const config = testConfig();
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

describe('boards', () => {
  let app: ReturnType<typeof makeApp>;
  let auth: { m_doc_session: string };

  beforeEach(async () => {
    app = makeApp();
    auth = await login(app);
  });

  it('creates, reads, updates, and deletes a board', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/boards',
      payload: { name: '草图' },
      cookies: auth,
    });
    expect(created.statusCode).toBe(200);
    const board = created.json();
    expect(board).toMatchObject({ nodeId: 'doc1', name: '草图', scene: DEFAULT_SCENE });

    const read = await app.inject({ url: `/api/boards/${board.id}`, cookies: auth });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual(board);

    const updated = await app.inject({
      method: 'PUT',
      url: `/api/boards/${board.id}`,
      payload: {
        scene: '{"type":"excalidraw","elements":[],"appState":{"zoom":1}}',
        name: '新名字',
      },
      cookies: auth,
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      name: '新名字',
      scene: '{"type":"excalidraw","elements":[],"appState":{"zoom":1}}',
    });
    expect(updated.json().updatedAt).toBeGreaterThanOrEqual(board.updatedAt);

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/boards/${board.id}`,
      cookies: auth,
    });
    expect(deleted.statusCode).toBe(204);
    const gone = await app.inject({ url: `/api/boards/${board.id}`, cookies: auth });
    expect(gone.statusCode).toBe(404);
  });

  it('defaults a blank name', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/boards',
      payload: { name: '   ' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: '白板 · 未命名', scene: DEFAULT_SCENE });
  });

  it('rejects boards under a folder', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes/folder1/boards',
      payload: { name: 'x' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(400);
  });

  it('lists boards on the document node', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/boards',
      payload: { name: 'A' },
      cookies: auth,
    });
    const node = await app.inject({ url: '/api/nodes/doc1', cookies: auth });
    expect(node.json().boards).toEqual([expect.objectContaining({ name: 'A' })]);
  });

  it('deletes the thumbnail and every board file, tolerating missing files', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/boards',
      payload: { name: '文件' },
      cookies: auth,
    });
    const board = created.json();
    app.db
      .prepare(
        `insert into board_files (file_id, board_id, mime, size, path, created_at)
         values ('f1', ?, 'image/png', 1, ?, 1)`
      )
      .run(board.id, `board-files/${board.id}/f1.png`);
    await app.storage.put(`thumbnails/${board.id}.png`, Buffer.from('x'));
    await app.storage.put(`board-files/${board.id}/f1.png`, Buffer.from('x'));
    await app.storage.put(`board-files/${board.id}/orphan.png`, Buffer.from('x'));

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/boards/${board.id}`,
      cookies: auth,
    });
    expect(res.statusCode).toBe(204);
    expect(app.db.prepare('select count(*) as n from boards').get()).toEqual({ n: 0 });
    expect(app.db.prepare('select count(*) as n from board_files').get()).toEqual({ n: 0 });
    expect(await app.storage.exists(`thumbnails/${board.id}.png`)).toBe(false);
    expect(await app.storage.exists(`board-files/${board.id}/f1.png`)).toBe(false);
    expect(await app.storage.exists(`board-files/${board.id}/orphan.png`)).toBe(false);
  });

  it('returns 404 for an unknown board', async () => {
    expect((await app.inject({ url: '/api/boards/missing', cookies: auth })).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/boards/missing',
          payload: { name: 'x' },
          cookies: auth,
        })
      ).statusCode
    ).toBe(404);
    expect(
      (await app.inject({ method: 'DELETE', url: '/api/boards/missing', cookies: auth })).statusCode
    ).toBe(404);
  });

  it('requires a session', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes/doc1/boards',
      payload: { name: 'x' },
    });
    expect(res.statusCode).toBe(401);
  });
});
