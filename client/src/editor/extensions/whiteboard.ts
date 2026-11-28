import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { BoardSummary } from '../../../../shared/types';
import { WhiteboardNodeView } from '../WhiteboardNodeView';

export interface WhiteboardOptions {
  onOpenBoard: (boardId: string) => void;
  onRenameBoard: (boardId: string, name: string) => void | Promise<void>;
  onDeleteBoard: (boardId: string) => void | Promise<void>;
}

export interface WhiteboardStorage {
  /**
   * Board metadata from the owning document (`DocNode.boards`), keyed by board
   * id. Names live there, never in the node attrs, so a rename in another place
   * stays consistent. Kept in storage rather than options because Tiptap 3's
   * `extension.options` getter returns a fresh object on every read.
   */
  boardNames: Record<string, BoardSummary>;
  /** Bumped when `boardNames` changes so node views re-render. */
  version: number;
}

declare module '@tiptap/core' {
  interface Storage {
    whiteboard: WhiteboardStorage;
  }
}

/**
 * Block node that embeds an Excalidraw board. The document only stores the
 * board id and the card's collapsed flag; the scene, thumbnail and name live on
 * the board itself.
 */
export const Whiteboard = Node.create<WhiteboardOptions, WhiteboardStorage>({
  name: 'whiteboard',
  group: 'block',
  atom: true,
  draggable: true,

  addOptions() {
    return {
      onOpenBoard: () => {},
      onRenameBoard: () => {},
      onDeleteBoard: () => {},
    };
  },

  addStorage() {
    return { boardNames: {}, version: 0 };
  },

  addAttributes() {
    return {
      boardId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-board-id'),
        renderHTML: (attributes) =>
          attributes.boardId ? { 'data-board-id': attributes.boardId as string } : {},
      },
      collapsed: {
        default: false,
        parseHTML: (element) => element.hasAttribute('data-collapsed'),
        renderHTML: (attributes) => (attributes.collapsed ? { 'data-collapsed': '' } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-whiteboard]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-whiteboard': '', class: 'whiteboard-node' }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(WhiteboardNodeView);
  },
});
