export type NodeKind = 'folder' | 'doc';

export interface TreeNode {
  id: string;
  parentId: string | null;
  kind: NodeKind;
  title: string;
  updatedAt: number;
  children: TreeNode[];
}

export interface TiptapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
}

export type TiptapDoc = TiptapNode;

export interface BoardSummary {
  id: string;
  name: string;
  updatedAt: number;
}

export interface BoardDetail {
  id: string;
  nodeId: string;
  name: string;
  scene: string;
  updatedAt: number;
}

export interface BoardFileMeta {
  fileId: string;
  mime: string;
  size: number;
}

export interface DocNode {
  id: string;
  parentId: string | null;
  kind: NodeKind;
  title: string;
  content: TiptapDoc | null;
  schemaVersion: number;
  updatedAt: number;
  boards: BoardSummary[];
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    currentUpdatedAt?: number;
  };
}
