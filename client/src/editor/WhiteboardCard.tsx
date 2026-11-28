import { useEffect, useState } from 'react';

export interface WhiteboardCardProps {
  boardId: string;
  name: string;
  collapsed: boolean;
  updatedAt: number;
  onOpen: (boardId: string) => void;
  onToggle: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}

/**
 * Card form of a whiteboard embedded in the document body. Double-clicking the
 * preview opens the fullscreen editor; the header controls collapse the card
 * and open the rename/delete menu.
 */
export function WhiteboardCard({
  boardId,
  name,
  collapsed,
  updatedAt,
  onOpen,
  onToggle,
  onRename,
  onDelete,
}: WhiteboardCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  // A new thumbnail revision (or a different board) should get a fresh try.
  useEffect(() => setImageFailed(false), [boardId, updatedAt]);

  const handleRename = () => {
    setMenuOpen(false);
    const next = window.prompt('白板名称', name);
    if (next === null) return;
    const trimmed = next.trim();
    if (trimmed && trimmed !== name) onRename(trimmed);
  };

  const handleDelete = () => {
    setMenuOpen(false);
    if (window.confirm('确定删除这块白板？此操作不可撤销。')) onDelete();
  };

  return (
    <div
      className={`whiteboard-card${collapsed ? ' whiteboard-card-collapsed' : ''}`}
      onDoubleClick={() => onOpen(boardId)}
    >
      <div className="whiteboard-card-head">
        <span className="whiteboard-card-name" title={name}>
          {name}
        </span>
        <button
          type="button"
          className="whiteboard-card-icon"
          aria-label={collapsed ? '展开白板' : '折叠白板'}
          aria-expanded={!collapsed}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          ▾
        </button>
        <div className="whiteboard-card-more">
          <button
            type="button"
            className="whiteboard-card-icon"
            aria-label="白板菜单"
            aria-expanded={menuOpen}
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen((open) => !open);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            ⋯
          </button>
          {menuOpen && (
            <div className="whiteboard-card-menu" role="menu">
              <button type="button" role="menuitem" onClick={handleRename}>
                重命名
              </button>
              <button
                type="button"
                role="menuitem"
                className="whiteboard-card-menu-danger"
                onClick={handleDelete}
              >
                删除
              </button>
            </div>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="whiteboard-card-body">
          {imageFailed ? (
            <div className="whiteboard-card-placeholder">暂无缩略图</div>
          ) : (
            <img
              className="whiteboard-card-thumb"
              src={`/api/boards/${boardId}/thumbnail?v=${updatedAt}`}
              alt={name}
              draggable={false}
              onError={() => setImageFailed(true)}
            />
          )}
        </div>
      )}
    </div>
  );
}
