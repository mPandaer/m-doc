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

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    currentUpdatedAt?: number;
  };
}
