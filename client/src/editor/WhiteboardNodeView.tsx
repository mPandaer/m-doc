import { NodeViewWrapper, useEditorState, type NodeViewProps } from '@tiptap/react';
import { WhiteboardCard } from './WhiteboardCard';
import type { WhiteboardOptions } from './extensions/whiteboard';

function readOptions(props: NodeViewProps): WhiteboardOptions {
  return props.extension.options as unknown as WhiteboardOptions;
}

/** Connects the presentational card to Tiptap state and the owning page. */
export function WhiteboardNodeView(props: NodeViewProps) {
  const { node, editor, updateAttributes, deleteNode } = props;
  const boardId = node.attrs.boardId as string | null;
  const collapsed = Boolean(node.attrs.collapsed);

  // Re-render when the page replaces the board metadata (rename/delete, or a
  // fresh thumbnail timestamp after closing the editor).
  useEditorState({
    editor,
    selector: ({ editor: current }) => current.storage.whiteboard?.version ?? 0,
  });

  if (!boardId) {
    return (
      <NodeViewWrapper className="whiteboard-node">
        <div className="whiteboard-card whiteboard-card-missing">白板已删除</div>
      </NodeViewWrapper>
    );
  }

  const options = readOptions(props);
  const board = editor.storage.whiteboard?.boardNames?.[boardId];

  return (
    <NodeViewWrapper className="whiteboard-node" data-drag-handle>
      <WhiteboardCard
        boardId={boardId}
        name={board?.name ?? '白板已删除'}
        collapsed={collapsed}
        updatedAt={board?.updatedAt ?? 0}
        onOpen={(id) => options.onOpenBoard(id)}
        onToggle={() => updateAttributes({ collapsed: !collapsed })}
        onRename={(name) => {
          void Promise.resolve(options.onRenameBoard(boardId, name)).catch(() => undefined);
        }}
        onDelete={() => {
          // Remove the node only once the board itself is gone; a failed
          // delete keeps the card so the user can retry.
          void Promise.resolve(options.onDeleteBoard(boardId)).then(
            () => deleteNode(),
            () => undefined,
          );
        }}
      />
    </NodeViewWrapper>
  );
}
