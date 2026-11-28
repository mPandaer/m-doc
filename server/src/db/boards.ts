import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { BoardDetail } from '../../../shared/types';

export const DEFAULT_BOARD_NAME = '白板 · 未命名';
export const DEFAULT_BOARD_SCENE = '{"type":"excalidraw","elements":[],"appState":{}}';

export interface BoardRow {
  id: string;
  node_id: string;
  name: string;
  scene: string;
  created_at: number;
  updated_at: number;
}

export interface CreateBoardInput {
  nodeId: string;
  name: string;
  now: number;
}

export interface UpdateBoardInput {
  name?: string;
  scene?: string;
}

export function toBoardDetail(row: BoardRow): BoardDetail {
  return {
    id: row.id,
    nodeId: row.node_id,
    name: row.name,
    scene: row.scene,
    updatedAt: row.updated_at,
  };
}

export function getBoardRow(db: Database.Database, id: string): BoardRow | undefined {
  return db.prepare('select * from boards where id = ?').get(id) as BoardRow | undefined;
}

export function getBoard(db: Database.Database, id: string): BoardDetail | undefined {
  const row = getBoardRow(db, id);
  return row ? toBoardDetail(row) : undefined;
}

export function createBoard(db: Database.Database, input: CreateBoardInput): BoardDetail {
  const id = randomUUID();
  const name = input.name || DEFAULT_BOARD_NAME;
  db.prepare(
    `insert into boards (id, node_id, name, scene, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?)`
  ).run(id, input.nodeId, name, DEFAULT_BOARD_SCENE, input.now, input.now);

  return toBoardDetail(getBoardRow(db, id)!);
}

export function updateBoard(
  db: Database.Database,
  id: string,
  input: UpdateBoardInput,
  now: number
): BoardDetail | undefined {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number> = [now];

  if (input.name !== undefined) {
    sets.push('name = ?');
    values.push(input.name);
  }
  if (input.scene !== undefined) {
    sets.push('scene = ?');
    values.push(input.scene);
  }

  values.push(id);
  db.prepare(`update boards set ${sets.join(', ')} where id = ?`).run(...values);

  const row = getBoardRow(db, id);
  return row ? toBoardDetail(row) : undefined;
}

/**
 * Deletes the board row (cascading board_files rows) and returns storage paths
 * that belonged to it so the caller can delete the files best-effort.
 */
export function deleteBoard(db: Database.Database, id: string): string[] {
  const files = db
    .prepare('select path from board_files where board_id = ?')
    .all(id) as Array<{ path: string }>;

  db.prepare('delete from boards where id = ?').run(id);

  return [`thumbnails/${id}.png`, ...files.map((file) => file.path)];
}
