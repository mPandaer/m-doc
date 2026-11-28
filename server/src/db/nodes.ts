import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { BoardSummary, NodeKind, TreeNode } from '../../../shared/types';

export interface NodeRow {
  id: string;
  parent_id: string | null;
  kind: NodeKind;
  title: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface CreateNodeInput {
  parentId: string | null;
  kind: NodeKind;
  title: string;
  now: number;
}

export interface UpdateNodeInput {
  title?: string;
  parentId?: string | null;
  sortOrder?: number;
}

export interface DocContentRow {
  node_id: string;
  content: string;
  schema_version: number;
  updated_at: number;
}

export function getNodeRow(db: Database.Database, id: string): NodeRow | undefined {
  return db.prepare('select * from nodes where id = ?').get(id) as NodeRow | undefined;
}

export function getDocContent(
  db: Database.Database,
  nodeId: string
): DocContentRow | undefined {
  return db
    .prepare('select * from doc_contents where node_id = ?')
    .get(nodeId) as DocContentRow | undefined;
}

export function getBoardSummaries(db: Database.Database, nodeId: string): BoardSummary[] {
  const rows = db
    .prepare(
      `select id, name, updated_at from boards
       where node_id = ?
       order by created_at, id`
    )
    .all(nodeId) as Array<{ id: string; name: string; updated_at: number }>;
  return rows.map((row) => ({ id: row.id, name: row.name, updatedAt: row.updated_at }));
}

export function saveDocContent(
  db: Database.Database,
  nodeId: string,
  content: string,
  now: number
): void {
  db.transaction(() => {
    db.prepare(
      `insert into doc_contents (node_id, content, schema_version, updated_at)
       values (?, ?, 1, ?)
       on conflict(node_id) do update set
         content = excluded.content,
         schema_version = excluded.schema_version,
         updated_at = excluded.updated_at`
    ).run(nodeId, content, now);
    db.prepare('update nodes set updated_at = ? where id = ?').run(now, nodeId);
  })();
}

export function toTreeNode(row: NodeRow): TreeNode {
  return {
    id: row.id,
    parentId: row.parent_id,
    kind: row.kind,
    title: row.title,
    updatedAt: row.updated_at,
    children: [],
  };
}

function assembleTree(rows: NodeRow[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const row of rows) {
    byId.set(row.id, toTreeNode(row));
  }

  const roots: TreeNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId === null ? undefined : byId.get(node.parentId);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

export function createNode(db: Database.Database, input: CreateNodeInput): NodeRow {
  const id = randomUUID();
  const { next } = db
    .prepare('select coalesce(max(sort_order) + 1, 0) as next from nodes where parent_id is ?')
    .get(input.parentId) as { next: number };

  db.prepare(
    `insert into nodes (id, parent_id, kind, title, sort_order, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.parentId, input.kind, input.title, next, input.now, input.now);

  return getNodeRow(db, id)!;
}

export function getTree(db: Database.Database): TreeNode[] {
  const rows = db
    .prepare('select * from nodes order by sort_order, created_at, id')
    .all() as NodeRow[];
  return assembleTree(rows);
}

export function getNodeTree(db: Database.Database, id: string): TreeNode | undefined {
  const rows = db
    .prepare(
      `with recursive subtree(id) as (
         select id from nodes where id = ?
         union all
         select n.id from nodes n join subtree s on n.parent_id = s.id
       )
       select * from nodes
       where id in (select id from subtree)
       order by sort_order, created_at, id`
    )
    .all(id) as NodeRow[];

  return assembleTree(rows)[0];
}

export function isDescendant(db: Database.Database, ancestorId: string, id: string): boolean {
  const seen = new Set<string>([id]);
  let current = getNodeRow(db, id);
  while (current?.parent_id) {
    if (current.parent_id === ancestorId) return true;
    if (seen.has(current.parent_id)) return false;
    seen.add(current.parent_id);
    current = getNodeRow(db, current.parent_id);
  }
  return false;
}

export function updateNode(
  db: Database.Database,
  id: string,
  input: UpdateNodeInput,
  now: number
): NodeRow | undefined {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [now];

  if (input.title !== undefined) {
    sets.push('title = ?');
    values.push(input.title);
  }
  if (input.parentId !== undefined) {
    sets.push('parent_id = ?');
    values.push(input.parentId);
  }
  if (input.sortOrder !== undefined) {
    sets.push('sort_order = ?');
    values.push(input.sortOrder);
  }

  values.push(id);
  db.prepare(`update nodes set ${sets.join(', ')} where id = ?`).run(...values);
  return getNodeRow(db, id);
}

function escapeLike(query: string): string {
  return query.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function searchNodes(db: Database.Database, query: string, limit = 50): TreeNode[] {
  const rows = db
    .prepare(
      `select * from nodes
       where title like ? escape '\\'
       order by updated_at desc, id
       limit ?`
    )
    .all(`%${escapeLike(query)}%`, limit) as NodeRow[];
  return rows.map(toTreeNode);
}

/**
 * Deletes a node and, through the foreign-key cascade, all of its descendants.
 * Returns storage paths that belong to the removed subtree so the caller can
 * delete the corresponding files best-effort after the transaction commits.
 */
export function deleteNode(db: Database.Database, id: string): string[] {
  const files = db
    .prepare(
      `with recursive subtree(id) as (
         select id from nodes where id = ?
         union all
         select n.id from nodes n join subtree s on n.parent_id = s.id
       )
       select 'thumbnails/' || b.id || '.png' as path
         from boards b where b.node_id in (select id from subtree)
       union all
       select bf.path
         from board_files bf join boards b on b.id = bf.board_id
         where b.node_id in (select id from subtree)
       union all
       select a.path
         from assets a where a.node_id in (select id from subtree)`
    )
    .all(id) as Array<{ path: string }>;

  db.transaction(() => {
    db.prepare('delete from nodes where id = ?').run(id);
  })();

  return files.map((file) => file.path);
}
