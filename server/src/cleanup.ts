import type Database from 'better-sqlite3';
import type { Storage } from './storage/local';

export interface CleanupReport {
  boards: string[];
  boardFiles: string[];
  assets: string[];
  files: string[];
  malformed: string[];
}

export interface RunCleanupOptions {
  db: Database.Database;
  storage: Storage;
  apply: boolean;
  /**
   * Destructive apply is blocked when any document content could not be
   * parsed, because the scan is then incomplete. Set this to proceed anyway.
   */
  force?: boolean;
}

export class IncompleteScanError extends Error {
  readonly code = 'INCOMPLETE_SCAN';

  constructor(malformed: string[]) {
    super(
      `扫描不完整：${malformed.length} 个文档内容无法解析（${malformed.join('、')}）。` +
        '为避免误删，已拒绝执行清理；确认风险后可加 --force 强制执行。'
    );
    this.name = 'IncompleteScanError';
  }
}

const ASSET_PATH_PREFIX = '/api/assets/';
const SCAN_PREFIXES = ['uploads', 'thumbnails', 'board-files'];

interface BoardScanRow {
  id: string;
  scene: string;
}

interface BoardFileScanRow {
  file_id: string;
  board_id: string;
  path: string;
}

interface AssetScanRow {
  id: string;
  path: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Walks an arbitrary Tiptap JSON tree, collecting whiteboard references and
 * image asset references. Unknown structures are ignored rather than rejected.
 */
function collectContentRefs(
  value: unknown,
  boardIds: Set<string>,
  assetIds: Set<string>
): void {
  if (Array.isArray(value)) {
    for (const child of value) collectContentRefs(child, boardIds, assetIds);
    return;
  }
  if (!isRecord(value)) return;

  if (value.type === 'whiteboard' && isRecord(value.attrs)) {
    const boardId = value.attrs.boardId;
    if (typeof boardId === 'string' && boardId) boardIds.add(boardId);
  }

  if (value.type === 'image' && isRecord(value.attrs)) {
    const src = value.attrs.src;
    if (typeof src === 'string' && src.startsWith(ASSET_PATH_PREFIX)) {
      const assetId = src.slice(ASSET_PATH_PREFIX.length).split(/[?#]/, 1)[0];
      if (assetId) assetIds.add(assetId);
    }
  }

  for (const child of Object.values(value)) {
    collectContentRefs(child, boardIds, assetIds);
  }
}

/**
 * Returns the file ids referenced by an Excalidraw scene, or `undefined` when
 * the scene has no `elements` array (including invalid JSON). Callers keep all
 * of that board's files in that case, so a damaged row never triggers data loss.
 */
function collectSceneFileIds(scene: string): Set<string> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(scene);
  } catch {
    return undefined;
  }

  if (!isRecord(parsed) || !Array.isArray(parsed.elements)) return undefined;

  const fileIds = new Set<string>();
  for (const element of parsed.elements) {
    if (isRecord(element) && typeof element.fileId === 'string' && element.fileId) {
      fileIds.add(element.fileId);
    }
  }
  return fileIds;
}

export async function runCleanup({
  db,
  storage,
  apply,
  force = false,
}: RunCleanupOptions): Promise<CleanupReport> {
  const boardRows = db.prepare('select id, scene from boards').all() as BoardScanRow[];
  const boardFileRows = db
    .prepare('select file_id, board_id, path from board_files')
    .all() as BoardFileScanRow[];
  const assetRows = db.prepare('select id, path from assets').all() as AssetScanRow[];

  // Content rows are user data; a damaged row must not break the whole scan,
  // but it makes every reference in that row invisible, so record it.
  const referencedBoards = new Set<string>();
  const referencedAssets = new Set<string>();
  const malformed: string[] = [];
  const contentRows = db
    .prepare('select node_id, content from doc_contents')
    .all() as Array<{ node_id: string; content: string }>;
  for (const row of contentRows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.content);
    } catch {
      malformed.push(row.node_id);
      continue;
    }
    collectContentRefs(parsed, referencedBoards, referencedAssets);
  }
  malformed.sort();

  const orphanBoardRows = boardRows.filter((board) => !referencedBoards.has(board.id));
  const orphanBoardIds = new Set(orphanBoardRows.map((board) => board.id));

  const sceneFileIds = new Map<string, Set<string> | undefined>();
  for (const board of boardRows) {
    sceneFileIds.set(board.id, collectSceneFileIds(board.scene));
  }

  // Rows belonging to orphan boards disappear with the board (ON DELETE CASCADE),
  // so only the files of kept boards are reported here.
  const orphanBoardFileRows = boardFileRows.filter((file) => {
    if (orphanBoardIds.has(file.board_id)) return false;
    const fileIds = sceneFileIds.get(file.board_id);
    return fileIds !== undefined && !fileIds.has(file.file_id);
  });

  const orphanAssetRows = assetRows.filter((asset) => !referencedAssets.has(asset.id));

  // A path is claimed while its row still exists. Orphan rows are reported in
  // their own section and their files are removed with them on apply.
  const claimedPaths = new Set<string>();
  for (const asset of assetRows) claimedPaths.add(asset.path);
  for (const file of boardFileRows) claimedPaths.add(file.path);
  for (const board of boardRows) claimedPaths.add(`thumbnails/${board.id}.png`);

  const diskFiles: string[] = [];
  for (const prefix of SCAN_PREFIXES) {
    diskFiles.push(...(await storage.list(prefix)));
  }
  const orphanFiles = diskFiles.filter((path) => !claimedPaths.has(path)).sort();

  const report: CleanupReport = {
    boards: orphanBoardRows.map((board) => board.id).sort(),
    boardFiles: orphanBoardFileRows.map((file) => file.file_id).sort(),
    assets: orphanAssetRows.map((asset) => asset.id).sort(),
    files: orphanFiles,
    malformed,
  };

  if (!apply) return report;

  if (malformed.length > 0 && !force) {
    throw new IncompleteScanError(malformed);
  }

  const pathsToDelete = new Set(report.files);
  for (const asset of orphanAssetRows) pathsToDelete.add(asset.path);
  for (const file of orphanBoardFileRows) pathsToDelete.add(file.path);
  for (const board of orphanBoardRows) {
    pathsToDelete.add(`thumbnails/${board.id}.png`);
    for (const file of boardFileRows) {
      if (file.board_id === board.id) pathsToDelete.add(file.path);
    }
  }

  db.transaction(() => {
    const deleteBoard = db.prepare('delete from boards where id = ?');
    for (const board of orphanBoardRows) deleteBoard.run(board.id);

    const deleteBoardFile = db.prepare(
      'delete from board_files where board_id = ? and file_id = ?'
    );
    for (const file of orphanBoardFileRows) {
      deleteBoardFile.run(file.board_id, file.file_id);
    }

    const deleteAsset = db.prepare('delete from assets where id = ?');
    for (const asset of orphanAssetRows) deleteAsset.run(asset.id);
  })();

  for (const path of pathsToDelete) {
    await storage.delete(path);
  }

  return report;
}
