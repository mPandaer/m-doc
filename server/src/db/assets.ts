import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

export interface AssetRow {
  id: string;
  node_id: string;
  filename: string;
  mime: string;
  size: number;
  path: string;
  created_at: number;
}

export function createAsset(db: Database.Database, row: AssetRow): void {
  db.prepare(
    `insert into assets (id, node_id, filename, mime, size, path, created_at)
     values (@id, @node_id, @filename, @mime, @size, @path, @created_at)`
  ).run(row);
}

export function getAsset(db: Database.Database, id: string): AssetRow | undefined {
  return db.prepare('select * from assets where id = ?').get(id) as AssetRow | undefined;
}

/**
 * Inserts an independent copy of `source` under `targetNodeId` with a fresh id
 * and storage path, keeping the filename, MIME type, and size intact.
 */
export function copyAsset(
  db: Database.Database,
  source: AssetRow,
  targetNodeId: string,
  extension: string,
  now: number
): AssetRow {
  const id = randomUUID();
  const path = `uploads/${id}.${extension}`;

  db.prepare(
    `insert into assets (id, node_id, filename, mime, size, path, created_at)
     values (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, targetNodeId, source.filename, source.mime, source.size, path, now);

  return getAsset(db, id)!;
}
