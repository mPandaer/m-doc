import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';

interface Migration {
  version: number;
  file: string;
}

const migrations: Migration[] = [{ version: 1, file: '001_init.sql' }];

export function openDb(dataDir: string): Database.Database {
  mkdirSync(dataDir, { recursive: true });

  const db = new Database(join(dataDir, 'm-doc.sqlite'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  const currentVersion = db.pragma('user_version', { simple: true }) as number;
  for (const migration of migrations) {
    if (migration.version <= currentVersion) continue;
    const sql = readFileSync(new URL(`./migrations/${migration.file}`, import.meta.url), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${migration.version}`);
    })();
  }

  return db;
}
