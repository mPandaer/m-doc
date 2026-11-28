import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { BoardDetail, BoardFileMeta } from '../../../shared/types';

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

/**
 * Inserts an independent copy of `source` under `targetNodeId`. File ids are
 * preserved within the new board so the copied scene's references resolve, but
 * every file gets a fresh storage path under the new board id.
 */
export function copyBoard(
  db: Database.Database,
  source: BoardRow,
  targetNodeId: string,
  files: BoardFileRow[],
  now: number
): BoardDetail {
  const id = randomUUID();

  db.transaction(() => {
    db.prepare(
      `insert into boards (id, node_id, name, scene, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?)`
    ).run(id, targetNodeId, source.name, source.scene, now, now);

    const insertFile = db.prepare(
      `insert into board_files (file_id, board_id, mime, size, path, created_at)
       values (?, ?, ?, ?, ?, ?)`
    );
    for (const file of files) {
      insertFile.run(
        file.file_id,
        id,
        file.mime,
        file.size,
        `board-files/${id}/${file.file_id}`,
        now
      );
    }
  })();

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

export interface BoardFileRow {
  file_id: string;
  board_id: string;
  mime: string;
  size: number;
  path: string;
  created_at: number;
}

export interface UpsertBoardFileInput {
  boardId: string;
  fileId: string;
  mime: string;
  size: number;
  path: string;
  now: number;
}

export function listBoardFiles(db: Database.Database, boardId: string): BoardFileMeta[] {
  const rows = db
    .prepare(
      `select file_id, mime, size from board_files
       where board_id = ?
       order by created_at, file_id`
    )
    .all(boardId) as Array<{ file_id: string; mime: string; size: number }>;

  return rows.map((row) => ({ fileId: row.file_id, mime: row.mime, size: row.size }));
}

export function listBoardFileRows(db: Database.Database, boardId: string): BoardFileRow[] {
  return db
    .prepare('select * from board_files where board_id = ? order by created_at, file_id')
    .all(boardId) as BoardFileRow[];
}

export function getBoardFileRow(
  db: Database.Database,
  boardId: string,
  fileId: string
): BoardFileRow | undefined {
  return db
    .prepare('select * from board_files where board_id = ? and file_id = ?')
    .get(boardId, fileId) as BoardFileRow | undefined;
}

export function getBoardFilesSize(db: Database.Database, boardId: string): number {
  const row = db
    .prepare('select coalesce(sum(size), 0) as total from board_files where board_id = ?')
    .get(boardId) as { total: number };
  return row.total;
}

/**
 * Inserts the file row or replaces the MIME, size, and path when the same
 * `(board_id, file_id)` is uploaded again.
 */
export function upsertBoardFile(db: Database.Database, input: UpsertBoardFileInput): void {
  db.prepare(
    `insert into board_files (file_id, board_id, mime, size, path, created_at)
     values (@fileId, @boardId, @mime, @size, @path, @now)
     on conflict (board_id, file_id) do update set
       mime = excluded.mime,
       size = excluded.size,
       path = excluded.path`
  ).run(input);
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
