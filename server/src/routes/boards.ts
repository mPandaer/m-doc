import { stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { resolve } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import {
  copyBoard,
  createBoard,
  deleteBoard,
  getBoard,
  getBoardFileRow,
  getBoardFilesSize,
  getBoardRow,
  listBoardFileRows,
  listBoardFiles,
  toBoardDetail,
  updateBoard,
  upsertBoardFile,
} from '../db/boards';
import { getNodeRow } from '../db/nodes';

const BOARD_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const BOARD_IMAGE_MIME_SET = new Set(BOARD_IMAGE_MIMES);
const SVG_MIME = 'image/svg+xml';
const THUMBNAIL_MIME = 'image/png';
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
const BOARD_FILE_CACHE_CONTROL = 'private, max-age=31536000, immutable';
const THUMBNAIL_CACHE_CONTROL = 'private, max-age=60';

const createSchema = z.object({
  name: z.string().nullish(),
});

const updateSchema = z.object({
  name: z.string().optional(),
  scene: z.string().optional(),
});

const copySchema = z.object({
  targetNodeId: z.string().min(1),
});

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function normalizeMime(value: string | undefined): string | undefined {
  const mime = value?.split(';')[0]?.trim().toLowerCase();
  return mime ? mime : undefined;
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((value) => value.trim())
    .some((value) => value === '*' || value === etag || value === `W/${etag}`);
}

export const boardRoutes: FastifyPluginAsync<{ config: Config }> = async (app, { config }) => {
  // Board images arrive as raw bytes. SVG is parsed only so the route can
  // reject it with the app's 415 envelope instead of Fastify's default body.
  for (const mime of [...BOARD_IMAGE_MIMES, SVG_MIME]) {
    app.addContentTypeParser(
      mime,
      { parseAs: 'buffer', bodyLimit: config.maxBoardFileBytes },
      (_req, body, done) => done(null, body)
    );
  }

  app.post<{ Params: { id: string } }>('/api/nodes/:id/boards', async (req, reply) => {
    const node = getNodeRow(app.db, req.params.id);
    if (!node) {
      return reply.code(404).send(errorBody('NOT_FOUND', '文档不存在'));
    }
    if (node.kind === 'folder') {
      return reply.code(400).send(errorBody('INVALID_TARGET', '文件夹不能创建白板'));
    }

    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_BODY', '请求参数无效'));
    }

    return createBoard(app.db, {
      nodeId: node.id,
      name: (parsed.data.name ?? '').trim(),
      now: Date.now(),
    });
  });

  app.get<{ Params: { id: string } }>('/api/boards/:id', async (req, reply) => {
    const board = getBoard(app.db, req.params.id);
    if (!board) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }
    return board;
  });

  app.post<{ Params: { id: string } }>('/api/boards/:id/copy', async (req, reply) => {
    const source = getBoardRow(app.db, req.params.id);
    if (!source) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }

    const parsed = copySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_BODY', '请求参数无效'));
    }

    const target = getNodeRow(app.db, parsed.data.targetNodeId);
    if (!target) {
      return reply.code(400).send(errorBody('INVALID_TARGET', '目标文档不存在'));
    }
    if (target.kind === 'folder') {
      return reply.code(400).send(errorBody('INVALID_TARGET', '文件夹不能接收白板'));
    }
    if (target.id === source.node_id) {
      return toBoardDetail(source);
    }

    const files = listBoardFileRows(app.db, source.id);
    let contents: Buffer[];
    try {
      contents = await Promise.all(files.map((file) => app.storage.get(file.path)));
    } catch (error) {
      if (isMissing(error)) {
        return reply.code(404).send(errorBody('NOT_FOUND', '白板文件缺失'));
      }
      throw error;
    }

    const thumbnailPath = `thumbnails/${source.id}.png`;
    let thumbnail: Buffer | undefined;
    try {
      if (await app.storage.exists(thumbnailPath)) {
        thumbnail = await app.storage.get(thumbnailPath);
      }
    } catch (error) {
      if (!isMissing(error)) throw error;
    }

    const copy = copyBoard(app.db, source, target.id, files, Date.now());
    await Promise.all(
      files.map((file, index) =>
        app.storage.put(`board-files/${copy.id}/${file.file_id}`, contents[index]!)
      )
    );
    if (thumbnail) {
      await app.storage.put(`thumbnails/${copy.id}.png`, thumbnail);
    }

    return copy;
  });

  app.put<{ Params: { id: string } }>('/api/boards/:id', async (req, reply) => {
    if (!getBoard(app.db, req.params.id)) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }

    const parsed = updateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_BODY', '请求参数无效'));
    }

    const { name: rawName, scene } = parsed.data;
    let name: string | undefined;
    if (rawName !== undefined) {
      name = rawName.trim();
      if (!name) {
        return reply.code(400).send(errorBody('INVALID_NAME', '白板名称不能为空'));
      }
    }

    const updated = updateBoard(
      app.db,
      req.params.id,
      { ...(name !== undefined ? { name } : {}), ...(scene !== undefined ? { scene } : {}) },
      Date.now()
    );
    if (!updated) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/boards/:id', async (req, reply) => {
    if (!getBoard(app.db, req.params.id)) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }

    const files = deleteBoard(app.db, req.params.id);
    await Promise.all([
      ...files.map((path) => app.storage.delete(path).catch(() => undefined)),
      // Remove any files left in the board directory even if their rows are gone.
      app.storage.deletePrefix(`board-files/${req.params.id}`).catch(() => undefined),
    ]);

    return reply.code(204).send();
  });

  app.put<{ Params: { id: string; fileId: string } }>(
    '/api/boards/:id/files/:fileId',
    async (req, reply) => {
      const { id, fileId } = req.params;
      if (!getBoard(app.db, id)) {
        return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
      }

      const mime = normalizeMime(req.headers['content-type']);
      if (!mime || !BOARD_IMAGE_MIME_SET.has(mime)) {
        return reply
          .code(415)
          .send(errorBody('UNSUPPORTED_MEDIA_TYPE', '仅支持 PNG、JPEG、GIF、WebP 图片'));
      }

      const data = req.body as Buffer | undefined;
      if (!Buffer.isBuffer(data)) {
        return reply.code(400).send(errorBody('INVALID_BODY', '请求体无效'));
      }
      if (data.length > config.maxBoardFileBytes) {
        return reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', '白板图片过大'));
      }

      const existing = getBoardFileRow(app.db, id, fileId);
      const projected = getBoardFilesSize(app.db, id) - (existing?.size ?? 0) + data.length;
      if (projected > config.maxBoardFilesBytes) {
        return reply
          .code(413)
          .send(errorBody('PAYLOAD_TOO_LARGE', '白板图片总大小超过限制'));
      }

      const path = `board-files/${id}/${fileId}`;
      await app.storage.put(path, data);
      upsertBoardFile(app.db, {
        boardId: id,
        fileId,
        mime,
        size: data.length,
        path,
        now: Date.now(),
      });

      return reply.code(204).send();
    }
  );

  app.get<{ Params: { id: string } }>('/api/boards/:id/files', async (req, reply) => {
    if (!getBoard(app.db, req.params.id)) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }
    return listBoardFiles(app.db, req.params.id);
  });

  app.get<{ Params: { id: string; fileId: string } }>(
    '/api/boards/:id/files/:fileId',
    async (req, reply) => {
      if (!getBoard(app.db, req.params.id)) {
        return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
      }

      const file = getBoardFileRow(app.db, req.params.id, req.params.fileId);
      if (!file) {
        return reply.code(404).send(errorBody('NOT_FOUND', '白板图片不存在'));
      }

      let data: Buffer;
      try {
        data = await app.storage.get(file.path);
      } catch (error) {
        if (isMissing(error)) {
          return reply.code(404).send(errorBody('NOT_FOUND', '白板图片不存在'));
        }
        throw error;
      }

      return reply
        .header('Content-Type', file.mime)
        .header('Content-Length', String(data.length))
        .header('Cache-Control', BOARD_FILE_CACHE_CONTROL)
        .header('X-Content-Type-Options', 'nosniff')
        .send(data);
    }
  );

  app.put<{ Params: { id: string } }>('/api/boards/:id/thumbnail', async (req, reply) => {
    if (!getBoard(app.db, req.params.id)) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }

    const mime = normalizeMime(req.headers['content-type']);
    if (mime !== THUMBNAIL_MIME) {
      return reply.code(415).send(errorBody('UNSUPPORTED_MEDIA_TYPE', '缩略图必须是 PNG'));
    }

    const data = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(data)) {
      return reply.code(400).send(errorBody('INVALID_BODY', '请求体无效'));
    }
    if (data.length > MAX_THUMBNAIL_BYTES) {
      return reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', '缩略图不能超过 2MB'));
    }

    await app.storage.put(`thumbnails/${req.params.id}.png`, data);
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>('/api/boards/:id/thumbnail', async (req, reply) => {
    const boardId = req.params.id;
    if (!getBoard(app.db, boardId)) {
      return reply.code(404).send(errorBody('NOT_FOUND', '白板不存在'));
    }

    const path = `thumbnails/${boardId}.png`;
    let info: Stats;
    try {
      info = await stat(resolve(config.dataDir, path));
    } catch (error) {
      if (isMissing(error)) {
        return reply.code(404).send(errorBody('NOT_FOUND', '缩略图不存在'));
      }
      throw error;
    }

    const etag = `"${Math.floor(info.mtimeMs).toString(16)}-${info.size.toString(16)}"`;
    const lastModified = new Date(info.mtimeMs).toUTCString();
    reply.header('ETag', etag).header('Last-Modified', lastModified);
    if (etagMatches(req.headers['if-none-match'], etag)) {
      return reply.code(304).send();
    }

    const data = await app.storage.get(path);
    return reply
      .header('Content-Type', THUMBNAIL_MIME)
      .header('Content-Length', String(data.length))
      .header('Cache-Control', THUMBNAIL_CACHE_CONTROL)
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  });
};
