import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { copyAsset, createAsset, getAsset } from '../db/assets';
import { getNodeRow } from '../db/nodes';

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

const CACHE_CONTROL = 'private, max-age=31536000, immutable';

function isFileTooLarge(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'FST_REQ_FILE_TOO_LARGE'
  );
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function drain(stream: Readable): Promise<void> {
  if (stream.readableEnded || stream.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => resolve();
    stream.once('end', finish);
    stream.once('error', finish);
    stream.once('close', finish);
    stream.resume();
  });
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function assetExtension(path: string, mime: string): string {
  const match = /\.([^./]+)$/.exec(path);
  return match?.[1] ?? MIME_EXTENSIONS[mime] ?? 'bin';
}

const copySchema = z.object({
  targetNodeId: z.string().min(1),
});

export const assetRoutes: FastifyPluginAsync<{ config: Config }> = async (app, { config }) => {
  app.post<{ Params: { id: string } }>('/api/nodes/:id/assets', async (req, reply) => {
    const node = app.db
      .prepare('select kind from nodes where id = ?')
      .get(req.params.id) as { kind: string } | undefined;

    if (!node) {
      return reply.code(404).send(errorBody('NOT_FOUND', '文档不存在'));
    }
    if (node.kind === 'folder') {
      return reply.code(400).send(errorBody('INVALID_TARGET', '文件夹不能上传图片'));
    }

    let file;
    try {
      file = await req.file();
    } catch (error) {
      if (isFileTooLarge(error)) {
        return reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', '图片文件过大'));
      }
      throw error;
    }

    if (!file) {
      return reply.code(400).send(errorBody('NO_FILE', '请选择要上传的图片'));
    }

    const extension = MIME_EXTENSIONS[file.mimetype];
    if (!extension) {
      await drain(file.file);
      return reply
        .code(415)
        .send(errorBody('UNSUPPORTED_MEDIA_TYPE', '仅支持 PNG、JPEG、GIF、WebP 图片'));
    }

    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch (error) {
      if (isFileTooLarge(error)) {
        return reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', '图片文件过大'));
      }
      throw error;
    }

    if (data.length > config.maxImageBytes) {
      return reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', '图片文件过大'));
    }

    const id = randomUUID();
    const path = `uploads/${id}.${extension}`;
    await app.storage.put(path, data);
    createAsset(app.db, {
      id,
      node_id: req.params.id,
      filename: file.filename || `image.${extension}`,
      mime: file.mimetype,
      size: data.length,
      path,
      created_at: Date.now(),
    });

    return { id, url: `/api/assets/${id}` };
  });

  app.post<{ Params: { id: string } }>('/api/assets/:id/copy', async (req, reply) => {
    const source = getAsset(app.db, req.params.id);
    if (!source) {
      return reply.code(404).send(errorBody('NOT_FOUND', '图片不存在'));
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
      return reply.code(400).send(errorBody('INVALID_TARGET', '文件夹不能接收图片'));
    }
    if (target.id === source.node_id) {
      return { id: source.id, url: `/api/assets/${source.id}` };
    }

    let data: Buffer;
    try {
      data = await app.storage.get(source.path);
    } catch (error) {
      if (isMissing(error)) {
        return reply.code(404).send(errorBody('NOT_FOUND', '图片不存在'));
      }
      throw error;
    }

    const copy = copyAsset(
      app.db,
      source,
      target.id,
      assetExtension(source.path, source.mime),
      Date.now()
    );
    await app.storage.put(copy.path, data);

    return { id: copy.id, url: `/api/assets/${copy.id}` };
  });

  app.get<{ Params: { id: string } }>('/api/assets/:id', async (req, reply) => {
    const asset = getAsset(app.db, req.params.id);
    if (!asset) {
      return reply.code(404).send(errorBody('NOT_FOUND', '图片不存在'));
    }

    let data: Buffer;
    try {
      data = await app.storage.get(asset.path);
    } catch (error) {
      if (isMissing(error)) {
        return reply.code(404).send(errorBody('NOT_FOUND', '图片不存在'));
      }
      throw error;
    }

    return reply
      .header('Content-Type', asset.mime)
      .header('Content-Length', String(data.length))
      .header('Cache-Control', CACHE_CONTROL)
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  });
};
