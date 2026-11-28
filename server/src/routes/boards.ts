import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  createBoard,
  deleteBoard,
  getBoard,
  updateBoard,
} from '../db/boards';
import { getNodeRow } from '../db/nodes';

const createSchema = z.object({
  name: z.string().nullish(),
});

const updateSchema = z.object({
  name: z.string().optional(),
  scene: z.string().optional(),
});

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export const boardRoutes: FastifyPluginAsync = async (app) => {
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
};
