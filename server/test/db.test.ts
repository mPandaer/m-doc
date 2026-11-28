import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db';
import { loadConfig } from '../src/config';
import { testConfig } from './helpers';

describe('database', () => {
  it('creates all tables and enables pragmas', () => {
    const db = openDb(testConfig().dataDir);
    const tables = db
      .prepare("select name from sqlite_master where type='table'")
      .all()
      .map((row: any) => row.name);
    expect(tables).toEqual(
      expect.arrayContaining(['nodes', 'doc_contents', 'boards', 'board_files', 'assets'])
    );
    expect(db.pragma('user_version', { simple: true })).toBe(1);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
    db.close();
  });

  it('creates a missing data directory', () => {
    const { dataDir } = testConfig();
    const nested = join(dataDir, 'nested', 'data');
    const db = openDb(nested);
    expect(existsSync(join(nested, 'm-doc.sqlite'))).toBe(true);
    db.close();
  });

  it('is idempotent across reopen', () => {
    const { dataDir } = testConfig();
    openDb(dataDir).close();
    const db = openDb(dataDir);
    expect(db.pragma('user_version', { simple: true })).toBe(1);
    db.close();
  });

  it('enforces the board_files composite primary key', () => {
    const db = openDb(testConfig().dataDir);
    const now = Date.now();
    db.prepare("insert into nodes (id, kind, title, created_at, updated_at) values ('n1', 'folder', 'root', ?, ?)").run(now, now);
    db.prepare("insert into boards (id, node_id, name, scene, created_at, updated_at) values ('b1', 'n1', 'board', '{}', ?, ?)").run(now, now);
    const insert = db.prepare(
      "insert into board_files (file_id, board_id, mime, size, path, created_at) values ('f1', 'b1', 'image/png', 1, 'p', ?)"
    );
    insert.run(now);
    expect(() => insert.run(now)).toThrow();
    db.close();
  });

  it('rejects a config without APP_PASSWORD', () => {
    expect(() => loadConfig({ SESSION_SECRET: 's' } as NodeJS.ProcessEnv)).toThrow(/APP_PASSWORD/);
  });

  it('rejects a config without SESSION_SECRET', () => {
    expect(() => loadConfig({ APP_PASSWORD: 'p' } as NodeJS.ProcessEnv)).toThrow(/SESSION_SECRET/);
  });
});
