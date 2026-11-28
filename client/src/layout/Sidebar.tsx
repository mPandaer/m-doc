import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { NodeKind, TreeNode } from '../../../shared/types';
import { useTree } from '../hooks/useTree';

interface SidebarProps {
  activeId: string | null;
  onSelect: (id: string) => void;
  /** Called after deleting the active document or a folder containing it. */
  onNavigateHome: () => void;
}

/** True when `node` is `id` or one of its descendants. */
function containsNode(node: TreeNode, id: string | null): boolean {
  if (!id) return false;
  if (node.id === id) return true;
  return node.children.some((child) => containsNode(child, id));
}

/** Finds a node by id in an unfiltered tree. */
function findNode(nodes: TreeNode[], id: string): TreeNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    const found = findNode(node.children, id);
    if (found) return found;
  }
  return null;
}

/** Keeps a node when its own title or any descendant title matches the query. */
function filterNodes(nodes: TreeNode[], query: string): TreeNode[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return nodes;

  return nodes.flatMap((node) => {
    if (node.title.toLowerCase().includes(needle)) return [node];
    const children = filterNodes(node.children, query);
    return children.length > 0 ? [{ ...node, children }] : [];
  });
}

export function Sidebar({ activeId, onSelect, onNavigateHome }: SidebarProps) {
  const { tree, loading, error, create, rename, remove } = useTree();
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [menuId, setMenuId] = useState<string | null>(null);

  const visible = useMemo(() => filterNodes(tree, query), [tree, query]);

  useEffect(() => {
    if (!menuId) return;
    const close = () => setMenuId(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuId]);

  /**
   * Create a document or folder under `parentId` (null = workspace root) and
   * reveal it. Folders have no page, so only documents are selected after
   * creation; a new child expands its parent folder.
   */
  async function createNode(kind: NodeKind, parentId: string | null) {
    try {
      const node = await create({
        parentId,
        kind,
        title: kind === 'folder' ? '新建文件夹' : '未命名',
      });
      if (parentId) {
        setCollapsed((current) => {
          if (!current.has(parentId)) return current;
          const next = new Set(current);
          next.delete(parentId);
          return next;
        });
      }
      setMenuId(null);
      if (kind === 'doc') onSelect(node.id);
    } catch {
      // Leave the tree unchanged; the failure surfaces on the next reload.
    }
  }

  function toggleFolder(id: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleRename(node: TreeNode) {
    setMenuId(null);
    const answer = window.prompt('重命名', node.title);
    if (answer === null) return;
    const title = answer.trim();
    if (!title || title === node.title) return;
    try {
      await rename(node.id, title);
    } catch {
      // Keep the previous title.
    }
  }

  async function handleDelete(node: TreeNode) {
    setMenuId(null);
    if (!window.confirm(`确定删除「${node.title}」吗？该操作不可撤销。`)) return;
    // `node` may come from the search-filtered view, whose children are pruned.
    // Check ancestry against the full tree so a deleted folder still counts
    // when the active document was filtered out of its visible children.
    const target = findNode(tree, node.id) ?? node;
    const removesActive = containsNode(target, activeId);
    try {
      await remove(node.id);
      if (removesActive) onNavigateHome();
    } catch {
      // Keep the node; the next reload will reconcile.
    }
  }

  function renderNodes(nodes: TreeNode[], depth: number): ReactNode {
    return nodes.map((node) => {
      const isFolder = node.kind === 'folder';
      const isCollapsed = collapsed.has(node.id);
      const isActive = node.id === activeId;

      return (
        <div key={node.id}>
          <div
            className={`tree-row${isActive ? ' tree-row-active' : ''}`}
            style={{ paddingLeft: 8 + depth * 24 }}
          >
            {isFolder ? (
              <button
                type="button"
                className="tree-caret"
                aria-label={isCollapsed ? '展开文件夹' : '收起文件夹'}
                onClick={() => toggleFolder(node.id)}
              >
                {isCollapsed ? '▸' : '▾'}
              </button>
            ) : (
              <span className="tree-caret tree-caret-doc" aria-hidden="true">
                ·
              </span>
            )}
            <button
              type="button"
              className="tree-row-label"
              onClick={() => (isFolder ? toggleFolder(node.id) : onSelect(node.id))}
            >
              {node.title}
            </button>
            <button
              type="button"
              className="tree-row-more"
              aria-label={`${node.title} 更多操作`}
              aria-haspopup="menu"
              aria-expanded={menuId === node.id}
              onClick={(event) => {
                event.stopPropagation();
                setMenuId(menuId === node.id ? null : node.id);
              }}
            >
              ⋯
            </button>
            {menuId === node.id ? (
              <div className="tree-menu" role="menu" onClick={(event) => event.stopPropagation()}>
                {isFolder ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className="tree-menu-item"
                      onClick={() => void createNode('doc', node.id)}
                    >
                      新建子文档
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="tree-menu-item"
                      onClick={() => void createNode('folder', node.id)}
                    >
                      新建子文件夹
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className="tree-menu-item"
                  onClick={() => void handleRename(node)}
                >
                  重命名
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="tree-menu-item tree-menu-danger"
                  onClick={() => void handleDelete(node)}
                >
                  删除
                </button>
              </div>
            ) : null}
          </div>
          {isFolder && !isCollapsed ? renderNodes(node.children, depth + 1) : null}
        </div>
      );
    });
  }

  return (
    <aside className="sidebar" aria-label="文档树">
      <div className="workspace">
        <span className="workspace-avatar" aria-hidden="true">
          M
        </span>
        <span className="workspace-name">mPandaer 的知识库</span>
      </div>

      <div className="sidebar-search">
        <input
          className="sidebar-search-input"
          type="search"
          placeholder="搜索文档"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <div className="sidebar-create-actions">
        <button type="button" className="new-doc-button" onClick={() => void createNode('doc', null)}>
          新建文档
        </button>
        <button
          type="button"
          className="new-folder-button"
          onClick={() => void createNode('folder', null)}
        >
          新建文件夹
        </button>
      </div>

      <div className="sidebar-tree">
        {loading ? <p className="sidebar-hint">加载中…</p> : null}
        {error ? <p className="sidebar-hint sidebar-error">{error}</p> : null}
        {!loading && !error && tree.length === 0 ? (
          <div className="sidebar-empty">
            <p>还没有文档</p>
            <button
              type="button"
              className="sidebar-empty-action"
              onClick={() => void createNode('doc', null)}
            >
              新建第一篇文档
            </button>
          </div>
        ) : null}
        {!loading && !error && tree.length > 0 && visible.length === 0 ? (
          <p className="sidebar-hint">没有匹配的文档</p>
        ) : null}
        {visible.length > 0 ? <div>{renderNodes(visible, 0)}</div> : null}
      </div>
    </aside>
  );
}
