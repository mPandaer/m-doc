import { useCallback, useEffect, useState } from 'react';
import type { NodeKind, TreeNode } from '../../../shared/types';
import { api } from '../api/client';

export interface CreateNodeInput {
  parentId: string | null;
  kind: NodeKind;
  title: string;
}

/**
 * Loads the document tree and wraps the node mutations so every change is
 * reflected by a fresh `api.tree()` read.
 */
export function useTree() {
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const next = await api.tree();
      setTree(next);
      setError(null);
    } catch {
      setError('文档树加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const create = useCallback(
    async (input: CreateNodeInput) => {
      const node = await api.createNode(input);
      await reload();
      return node;
    },
    [reload],
  );

  const rename = useCallback(
    async (id: string, title: string) => {
      await api.updateNode(id, { title });
      await reload();
    },
    [reload],
  );

  const remove = useCallback(
    async (id: string) => {
      await api.deleteNode(id);
      await reload();
    },
    [reload],
  );

  return { tree, loading, error, reload, create, rename, remove };
}
