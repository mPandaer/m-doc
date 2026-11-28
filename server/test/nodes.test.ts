import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { testConfig } from './helpers';

function makeApp() {
  const config = testConfig();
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

describe('nodes', () => {
  let app: ReturnType<typeof makeApp>;
  let auth: { m_doc_session: string };

  beforeEach(async () => {
    app = makeApp();
    app.db
      .prepare(
        "insert into nodes (id,parent_id,kind,title,sort_order,created_at,updated_at) values ('root',null,'folder','Inbox',0,1,1)"
      )
      .run();
    auth = await login(app);
  });

  it('creates a nested tree', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/nodes',
      payload: { parentId: 'root', kind: 'doc', title: '第一篇' },
      cookies: auth,
    });
    expect(created.statusCode).toBe(200);
    const tree = await app.inject({ url: '/api/tree', cookies: auth });
    expect(tree.json()).toContainEqual(
      expect.objectContaining({
        id: 'root',
        children: [expect.objectContaining({ title: '第一篇' })],
      })
    );
  });

  it('renames a node', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/nodes/root',
      payload: { title: '资料' },
      cookies: auth,
    });
    expect(res.json().title).toBe('资料');
  });

  it('rejects moving a folder into its own descendant', async () => {
    const child = await app.inject({
      method: 'POST',
      url: '/api/nodes',
      payload: { parentId: 'root', kind: 'folder', title: 'Child' },
      cookies: auth,
    });
    const childId = child.json().id;
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/nodes/root',
      payload: { parentId: childId },
      cookies: auth,
    });
    expect(res.statusCode).toBe(400);
  });

  it('cascades delete to children, boards, assets, and files', async () => {
    app.db
      .prepare(
        "insert into nodes (id,parent_id,kind,title,sort_order,created_at,updated_at) values ('doc1','root','doc','Doc',0,1,1)"
      )
      .run();
    app.db
      .prepare(
        "insert into boards (id,node_id,name,scene,created_at,updated_at) values ('b1','doc1','B','{}',1,1)"
      )
      .run();
    app.db
      .prepare(
        "insert into board_files (file_id,board_id,mime,size,path,created_at) values ('f1','b1','image/png',1,'board-files/b1/f1.png',1)"
      )
      .run();
    app.db
      .prepare(
        "insert into assets (id,node_id,filename,mime,size,path,created_at) values ('a1','doc1','a.png','image/png',1,'uploads/a1.png',1)"
      )
      .run();
    await app.storage.put('uploads/a1.png', Buffer.from('x'));
    await app.storage.put('thumbnails/b1.png', Buffer.from('x'));
    await app.storage.put('board-files/b1/f1.png', Buffer.from('x'));
    const res = await app.inject({ method: 'DELETE', url: '/api/nodes/root', cookies: auth });
    expect(res.statusCode).toBe(204);
    expect(app.db.prepare('select count(*) as n from nodes').get()).toEqual({ n: 0 });
    expect(app.db.prepare('select count(*) as n from boards').get()).toEqual({ n: 0 });
    expect(await app.storage.exists('uploads/a1.png')).toBe(false);
    expect(await app.storage.exists('thumbnails/b1.png')).toBe(false);
    expect(await app.storage.exists('board-files/b1/f1.png')).toBe(false);
  });

  it('searches titles', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/nodes',
      payload: { parentId: null, kind: 'doc', title: 'M-DOC 设计' },
      cookies: auth,
    });
    const res = await app.inject({ url: '/api/search?q=M-DOC', cookies: auth });
    expect(res.json()).toEqual([expect.objectContaining({ title: 'M-DOC 设计' })]);
  });

  it('treats % and _ in search as literal characters', async () => {
    const create = (title: string) =>
      app.inject({
        method: 'POST',
        url: '/api/nodes',
        payload: { parentId: null, kind: 'doc', title },
        cookies: auth,
      });
    await create('100% 完成');
    await create('100 完成');
    await create('a_b');
    await create('axb');

    const search = (q: string) =>
      app.inject({ url: `/api/search?q=${encodeURIComponent(q)}`, cookies: auth });

    const percent = await search('100%');
    expect(percent.json()).toEqual([expect.objectContaining({ title: '100% 完成' })]);

    const underscore = await search('a_b');
    expect(underscore.json()).toEqual([expect.objectContaining({ title: 'a_b' })]);

    const contains = await search('100');
    const titles = contains
      .json()
      .map((node: { title: string }) => node.title)
      .sort();
    expect(titles).toEqual(['100 完成', '100% 完成']);
  });

  it('defaults a blank title to 未命名', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes',
      payload: { parentId: 'root', kind: 'doc', title: '   ' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().title).toBe('未命名');
  });

  it('rejects a non-folder parent', async () => {
    app.db
      .prepare(
        "insert into nodes (id,parent_id,kind,title,sort_order,created_at,updated_at) values ('doc1','root','doc','Doc',0,1,1)"
      )
      .run();
    const res = await app.inject({
      method: 'POST',
      url: '/api/nodes',
      payload: { parentId: 'doc1', kind: 'doc', title: 'Nope' },
      cookies: auth,
    });
    expect(res.statusCode).toBe(400);
  });
});
