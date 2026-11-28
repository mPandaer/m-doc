import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { runCleanup } from '../src/cleanup';
import { testConfig } from './helpers';

function seed() {
  const config = testConfig();
  const db = openDb(config.dataDir);
  const storage = new LocalStorage(config.dataDir);
  return { db, storage };
}

describe('cleanup', () => {
  it('reports orphans in dry-run and deletes them on apply', async () => {
    const { db, storage } = seed();
    db.prepare("insert into nodes values ('doc1',null,'doc','D',0,1,1)").run();
    db.prepare("insert into doc_contents values ('doc1','{\"type\":\"doc\",\"content\":[]}',1,1)").run();
    db.prepare("insert into boards values ('keep','doc1','K','{}',1,1)").run();
    db.prepare("insert into boards values ('orphan','doc1','O','{}',1,1)").run();
    db.prepare("insert into assets values ('keepA','doc1','a.png','image/png',1,'uploads/keepA.png',1)").run();
    db.prepare("insert into assets values ('orphanA','doc1','b.png','image/png',1,'uploads/orphanA.png',1)").run();
    await storage.put('uploads/keepA.png', Buffer.from('x'));
    await storage.put('uploads/orphanA.png', Buffer.from('x'));
    await storage.put('uploads/stray.png', Buffer.from('x'));
    db.prepare("insert or replace into doc_contents values ('doc1','{\"type\":\"doc\",\"content\":[{\"type\":\"whiteboard\",\"attrs\":{\"boardId\":\"keep\"}},{\"type\":\"image\",\"attrs\":{\"src\":\"/api/assets/keepA\"}}]}',1,1)").run();

    const report = await runCleanup({ db, storage, apply: false });
    expect(report.boards).toEqual(['orphan']);
    expect(report.assets).toEqual(['orphanA']);
    expect(report.files).toContain('uploads/stray.png');
    expect(report.malformed).toEqual([]);
    expect(db.prepare('select count(*) as n from boards').get()).toEqual({ n: 2 });

    await runCleanup({ db, storage, apply: true });
    expect(db.prepare('select count(*) as n from boards').get()).toEqual({ n: 1 });
    expect(db.prepare('select count(*) as n from assets').get()).toEqual({ n: 1 });
    expect(await storage.exists('uploads/orphanA.png')).toBe(false);
    expect(await storage.exists('uploads/stray.png')).toBe(false);
    expect(await storage.exists('uploads/keepA.png')).toBe(true);
  });

  it('reports malformed content and blocks apply unless forced', async () => {
    const { db, storage } = seed();
    db.prepare("insert into nodes values ('doc1',null,'doc','D',0,1,1)").run();
    db.prepare("insert into nodes values ('doc2',null,'doc','Bad',0,1,1)").run();
    const scene = JSON.stringify({ type: 'excalidraw', elements: [{ fileId: 'keepF' }] });
    db.prepare("insert into boards values ('b1','doc1','B',?,1,1)").run(scene);
    db.prepare("insert into boards values ('b2','doc2','Bad',?,1,1)").run(scene);
    db.prepare("insert into doc_contents values ('doc1',?,1,1)").run(
      JSON.stringify({
        type: 'doc',
        content: [
          { type: 'whiteboard', attrs: { boardId: 'b1' } },
          { type: 'image', attrs: { src: '/api/assets/keepA' } },
        ],
      })
    );
    // Truncated JSON: the references below are invisible to the scan.
    db.prepare("insert into doc_contents values ('doc2',?,1,1)").run(
      '{"type":"doc","content":[{"type":"whiteboard","attrs":{"boardId":"b2"}},' +
        '{"type":"image","attrs":{"src":"/api/assets/badA"}}'
    );
    db.prepare("insert into board_files values ('keepF','b1','image/png',1,'board-files/b1/keepF',1)").run();
    db.prepare("insert into board_files values ('gone','b1','image/png',1,'board-files/b1/gone',1)").run();
    db.prepare("insert into assets values ('keepA','doc1','a.png','image/png',1,'uploads/keepA.png',1)").run();
    db.prepare("insert into assets values ('badA','doc2','b.png','image/png',1,'uploads/badA.png',1)").run();
    await storage.put('board-files/b1/keepF', Buffer.from('x'));
    await storage.put('board-files/b1/gone', Buffer.from('x'));
    await storage.put('uploads/keepA.png', Buffer.from('x'));
    await storage.put('uploads/badA.png', Buffer.from('x'));
    await storage.put('thumbnails/b1.png', Buffer.from('x'));
    await storage.put('thumbnails/stray.png', Buffer.from('x'));

    const report = await runCleanup({ db, storage, apply: false });
    expect(report.malformed).toEqual(['doc2']);
    expect(report.boards).toEqual(['b2']);
    expect(report.boardFiles).toEqual(['gone']);
    expect(report.assets).toEqual(['badA']);
    expect(report.files).toEqual(['thumbnails/stray.png']);

    await expect(runCleanup({ db, storage, apply: true })).rejects.toMatchObject({
      code: 'INCOMPLETE_SCAN',
    });
    expect(db.prepare('select count(*) as n from boards').get()).toEqual({ n: 2 });
    expect(db.prepare('select count(*) as n from assets').get()).toEqual({ n: 2 });
    expect(db.prepare('select count(*) as n from board_files').get()).toEqual({ n: 2 });
    for (const path of ['board-files/b1/gone', 'uploads/badA.png', 'thumbnails/stray.png']) {
      expect(await storage.exists(path)).toBe(true);
    }

    await runCleanup({ db, storage, apply: true, force: true });
    expect(db.prepare('select id from boards').all()).toEqual([{ id: 'b1' }]);
    expect(db.prepare('select id from assets').all()).toEqual([{ id: 'keepA' }]);
    expect(db.prepare('select file_id from board_files').all()).toEqual([{ file_id: 'keepF' }]);
    expect(await storage.exists('board-files/b1/gone')).toBe(false);
    expect(await storage.exists('uploads/badA.png')).toBe(false);
    expect(await storage.exists('thumbnails/stray.png')).toBe(false);
    expect(await storage.exists('board-files/b1/keepF')).toBe(true);
    expect(await storage.exists('uploads/keepA.png')).toBe(true);
    expect(await storage.exists('thumbnails/b1.png')).toBe(true);
  });

  it('keeps board files when the scene cannot be parsed', async () => {
    const { db, storage } = seed();
    db.prepare("insert into nodes values ('doc1',null,'doc','D',0,1,1)").run();
    db.prepare("insert into boards values ('b1','doc1','B','not json',1,1)").run();
    db.prepare("insert into doc_contents values ('doc1',?,1,1)").run(
      JSON.stringify({
        type: 'doc',
        content: [{ type: 'whiteboard', attrs: { boardId: 'b1' } }],
      })
    );
    db.prepare("insert into board_files values ('f1','b1','image/png',1,'board-files/b1/f1',1)").run();
    await storage.put('board-files/b1/f1', Buffer.from('x'));

    const report = await runCleanup({ db, storage, apply: true });
    expect(report.boards).toEqual([]);
    expect(report.boardFiles).toEqual([]);
    expect(report.files).toEqual([]);
    expect(report.malformed).toEqual([]);
    expect(await storage.exists('board-files/b1/f1')).toBe(true);
  });
});
