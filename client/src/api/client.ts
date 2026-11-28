import type {
  ApiErrorBody,
  BoardDetail,
  BoardFileMeta,
  DocNode,
  NodeKind,
  TiptapDoc,
  TreeNode,
} from '../../../shared/types';
import { gzipJson } from '../lib/gzip';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** The server's `{ error }` payload, when it sent one. */
    public detail?: ApiErrorBody,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  /** Redirect to /login when the request is unauthorized. Login itself opts out. */
  redirectOn401?: boolean;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  { redirectOn401 = true }: RequestOptions = {},
): Promise<T> {
  const res = await fetch(path, { ...init, credentials: 'same-origin' });
  if (res.status === 401 && redirectOn401) {
    window.location.assign('/login');
    throw new ApiError(401, 'UNAUTHORIZED', '未登录');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(
      res.status,
      body?.error?.code ?? 'ERROR',
      body?.error?.message ?? '请求失败',
      body ?? undefined,
    );
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

/** Like `request`, but for endpoints that return raw bytes (board images). */
async function requestBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const res = await fetch(path, { ...init, credentials: 'same-origin' });
  if (res.status === 401) {
    window.location.assign('/login');
    throw new ApiError(401, 'UNAUTHORIZED', '未登录');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(
      res.status,
      body?.error?.code ?? 'ERROR',
      body?.error?.message ?? '请求失败',
      body ?? undefined,
    );
  }
  return res.blob();
}

export const api = {
  login: (password: string) =>
    request<void>(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      },
      { redirectOn401: false },
    ),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  status: () => request<{ authenticated: boolean }>('/api/auth/status'),
  tree: () => request<TreeNode[]>('/api/tree'),
  createNode: (input: { parentId: string | null; kind: NodeKind; title: string }) =>
    request<TreeNode>('/api/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  updateNode: (
    id: string,
    patch: { title?: string; parentId?: string | null; sortOrder?: number },
  ) =>
    request<TreeNode>(`/api/nodes/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteNode: (id: string) => request<void>(`/api/nodes/${id}`, { method: 'DELETE' }),
  getNode: (id: string) => request<DocNode>(`/api/nodes/${id}`),
  saveContent: async (
    id: string,
    content: TiptapDoc,
    baseUpdatedAt: number,
    { keepalive = false }: { keepalive?: boolean } = {},
  ) => {
    if (keepalive) {
      // Used by the unload flush. Skip gzip so `fetch` starts synchronously
      // inside the `beforeunload` handler and survives the page teardown.
      return request<{ updatedAt: number }>(`/api/nodes/${id}/content`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, baseUpdatedAt }),
        keepalive: true,
      });
    }
    const { body, headers } = await gzipJson({ content, baseUpdatedAt });
    return request<{ updatedAt: number }>(`/api/nodes/${id}/content`, {
      method: 'PUT',
      headers,
      body,
    });
  },
  uploadAsset: (nodeId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ id: string; url: string }>(`/api/nodes/${nodeId}/assets`, {
      method: 'POST',
      body: form,
    });
  },
  exportNode: (id: string, format: 'md' | 'html') =>
    requestBlob(`/api/nodes/${id}/export?format=${format}`),
  copyAsset: (id: string, targetNodeId: string) =>
    request<{ id: string; url: string }>(`/api/assets/${id}/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetNodeId }),
    }),

  // ----- Whiteboards -----

  createBoard: (nodeId: string, name: string) =>
    request<BoardDetail>(`/api/nodes/${nodeId}/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  getBoard: (id: string) => request<BoardDetail>(`/api/boards/${id}`),
  updateBoard: (id: string, patch: { name?: string; scene?: string }) =>
    request<BoardDetail>(`/api/boards/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteBoard: (id: string) => request<void>(`/api/boards/${id}`, { method: 'DELETE' }),
  listBoardFiles: (id: string) => request<BoardFileMeta[]>(`/api/boards/${id}/files`),
  getBoardFile: (id: string, fileId: string) =>
    requestBlob(`/api/boards/${id}/files/${encodeURIComponent(fileId)}`),
  uploadBoardFile: (id: string, fileId: string, blob: Blob) =>
    request<void>(`/api/boards/${id}/files/${encodeURIComponent(fileId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
    }),
  putThumbnail: (id: string, blob: Blob) =>
    request<void>(`/api/boards/${id}/thumbnail`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: blob,
    }),
  copyBoard: (id: string, targetNodeId: string) =>
    request<BoardDetail>(`/api/boards/${id}/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetNodeId }),
    }),
};
