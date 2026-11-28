import type { FastifyPluginAsync } from 'fastify';
import type { TiptapDoc } from '../../../shared/types';
import { getAsset } from '../db/assets';
import { getBoardRow } from '../db/boards';
import { getDocContent, getNodeRow } from '../db/nodes';
import { toHtml } from '../export/html';
import { toMarkdown, type ExportContext } from '../export/markdown';
import { buildZip, type ZipEntry } from '../export/zip';

const ASSET_SRC_PREFIX = '/api/assets/';
const ILLEGAL_FILENAME_CODES = new Set([47, 92, 58, 42, 63, 34, 60, 62, 124]);
const FALLBACK_FILENAME = '未命名';
const FALLBACK_BOARD_NAME = '白板';
const MISSING_ASSET_EXTENSION = 'bin';

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function sanitizeFilename(title: string): string {
  let name = '';
  for (const char of title) {
    name += ILLEGAL_FILENAME_CODES.has(char.charCodeAt(0)) ? '-' : char;
  }
  name = name.trim();
  return name || FALLBACK_FILENAME;
}

function assetExtension(path: string): string {
  const match = /\.([^./]+)$/.exec(path);
  return match?.[1] ?? MISSING_ASSET_EXTENSION;
}

/**
 * Collects the asset and whiteboard ids referenced anywhere in the Tiptap
 * tree. Unknown structures are ignored rather than rejected.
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
    if (typeof src === 'string' && src.startsWith(ASSET_SRC_PREFIX)) {
      const assetId = src.slice(ASSET_SRC_PREFIX.length).split(/[?#]/, 1)[0];
      if (assetId) assetIds.add(assetId);
    }
  }

  for (const child of Object.values(value)) {
    collectContentRefs(child, boardIds, assetIds);
  }
}

export const exportRoutes: FastifyPluginAsync = async (app) => {
  app.get<{
    Params: { id: string };
    Querystring: { format?: string };
  }>('/api/nodes/:id/export', async (req, reply) => {
    const node = getNodeRow(app.db, req.params.id);
    if (!node) {
      return reply.code(404).send(errorBody('NOT_FOUND', '文档不存在'));
    }
    if (node.kind === 'folder') {
      return reply.code(400).send(errorBody('INVALID_KIND', '文件夹不能导出'));
    }

    const format = req.query.format;
    if (format !== 'md' && format !== 'html') {
      return reply.code(400).send(errorBody('INVALID_FORMAT', '不支持的导出格式'));
    }

    const stored = getDocContent(app.db, node.id);
    const doc = stored
      ? (JSON.parse(stored.content) as TiptapDoc)
      : ({ type: 'doc', content: [] } as TiptapDoc);

    const boardIds = new Set<string>();
    const assetIds = new Set<string>();
    collectContentRefs(doc, boardIds, assetIds);

    const boardNames = new Map<string, string>();
    for (const boardId of boardIds) {
      boardNames.set(boardId, getBoardRow(app.db, boardId)?.name ?? FALLBACK_BOARD_NAME);
    }

    const assetPaths = new Map<string, string>();
    for (const assetId of assetIds) {
      const asset = getAsset(app.db, assetId);
      const extension = asset ? assetExtension(asset.path) : MISSING_ASSET_EXTENSION;
      assetPaths.set(assetId, `assets/${assetId}.${extension}`);
    }

    const ctx: ExportContext = {
      title: node.title,
      boardName: (boardId) => boardNames.get(boardId) ?? FALLBACK_BOARD_NAME,
      assetPath: (assetId) => assetPaths.get(assetId) ?? `assets/${assetId}.${MISSING_ASSET_EXTENSION}`,
      boardImagePath: (boardId) => `boards/${boardId}.png`,
    };

    const name = sanitizeFilename(node.title);
    const entries: ZipEntry[] = [];
    if (format === 'md') {
      entries.push({ name: `${name}.md`, data: Buffer.from(toMarkdown(doc, ctx), 'utf8') });
    } else {
      entries.push({ name: 'index.html', data: Buffer.from(toHtml(doc, ctx), 'utf8') });
    }

    for (const assetId of assetIds) {
      const asset = getAsset(app.db, assetId);
      if (!asset) continue;
      try {
        const data = await app.storage.get(asset.path);
        entries.push({ name: assetPaths.get(assetId)!, data });
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }

    for (const boardId of boardIds) {
      try {
        const data = await app.storage.get(`thumbnails/${boardId}.png`);
        entries.push({ name: `boards/${boardId}.png`, data });
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }

    const zip = await buildZip(entries);
    return reply
      .header('Content-Type', 'application/zip')
      .header(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(`${name}.zip`)}`
      )
      .header('Content-Length', String(zip.length))
      .send(zip);
  });
};
