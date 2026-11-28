import type Database from 'better-sqlite3';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { TreeNode } from '../../../shared/types';
import {
  createNode,
  deleteNode,
  getNodeRow,
  getNodeTree,
  getTree,
  isDescendant,
  searchNodes,
  toTreeNode,
  updateNode,
} from '../db/nodes';

const DEFAULT_TITLE = '未命名';
const MAX_TITLE_LENGTH = 200;

const createSchema = z.object({
  parentId: z.string().min(1).nullable().optional(),
  kind: z.enum(['folder', 'doc']),
  title: z.string().nullish(),
});

const patchSchema = z.object({
  title: z.string().optional(),
  parentId: z.string().min(1).nullable().optional(),
  sortOrder: z.number().int().optional(),
});

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function validTitle(raw: string | null | undefined): string | null {
  const title = (raw ?? '').trim();
  if (!title) return DEFAULT_TITLE;
  if (title.length > MAX_TITLE_LENGTH) return null;
  return title;
}

function invalidParent(
  db: Database.Database,
  nodeId: string | null,
  parentId: string
): { code: string; message: string } | null {
  if (nodeId !== null && parentId === nodeId) {
    return { code: 'INVALID_PARENT', message: '不能移动到自身' };
  }
  const parent = getNodeRow(db, parentId);
  if (!parent) {
    return { code: 'INVALID_PARENT', message: '目标文件夹不存在' };
  }
  if (parent.kind !== 'folder') {
    return { code: 'INVALID_PARENT', message: '目标不是文件夹' };
  }
  if (nodeId !== null && isDescendant(db, nodeId, parentId)) {
    return { code: 'INVALID_PARENT', message: '不能移动到自己的子文件夹' };
  }
  return null;
}

export const nodeRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/tree', async () => getTree(app.db));

  app.get<{ Querystring: { q?: string } }>('/api/search', async (req) => {
    const query = (req.query.q ?? '').trim();
    if (!query) return [] as TreeNode[];
    return searchNodes(app.db, query);
  });

  app.post('/api/nodes', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_BODY', '请求参数无效'));
    }

    const { parentId = null, kind } = parsed.data;
    const title = validTitle(parsed.data.title);
    if (title === null) {
      return reply.code(400).send(errorBody('INVALID_TITLE', '标题长度不能超过 200 个字符'));
    }

    if (parentId !== null) {
      const problem = invalidParent(app.db, null, parentId);
      if (problem) return reply.code(400).send(errorBody(problem.code, problem.message));
    }

    const node = createNode(app.db, { parentId, kind, title, now: Date.now() });
    return getNodeTree(app.db, node.id) ?? toTreeNode(node);
  });

  app.patch<{ Params: { id: string } }>('/api/nodes/:id', async (req, reply) => {
    const existing = getNodeRow(app.db, req.params.id);
    if (!existing) {
      return reply.code(404).send(errorBody('NOT_FOUND', '文档不存在'));
    }

    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_BODY', '请求参数无效'));
    }

    const { title: rawTitle, parentId, sortOrder } = parsed.data;
    let title: string | undefined;
    if (rawTitle !== undefined) {
      const normalized = rawTitle.trim();
      if (!normalized || normalized.length > MAX_TITLE_LENGTH) {
        return reply.code(400).send(errorBody('INVALID_TITLE', '标题长度应为 1–200 个字符'));
      }
      title = normalized;
    }

    if (parentId !== undefined && parentId !== null) {
      const problem = invalidParent(app.db, existing.id, parentId);
      if (problem) return reply.code(400).send(errorBody(problem.code, problem.message));
    }

    const updated = updateNode(
      app.db,
      existing.id,
      {
        ...(title !== undefined ? { title } : {}),
        ...(parentId !== undefined ? { parentId } : {}),
        ...(sortOrder !== undefined ? { sortOrder } : {}),
      },
      Date.now()
    );

    return getNodeTree(app.db, existing.id) ?? toTreeNode(updated!);
  });

  app.delete<{ Params: { id: string } }>('/api/nodes/:id', async (req, reply) => {
    if (!getNodeRow(app.db, req.params.id)) {
      return reply.code(404).send(errorBody('NOT_FOUND', '文档不存在'));
    }

    const files = deleteNode(app.db, req.params.id);
    await Promise.all(
      files.map((path) => app.storage.delete(path).catch(() => undefined))
    );

    return reply.code(204).send();
  });
};
