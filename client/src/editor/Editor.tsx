import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import type { BoardSummary, TiptapDoc } from '../../../shared/types';
import { api } from '../api/client';
import { editorExtensions } from './extensions';
import { createSlashExtension, setAssetUploader } from './extensions/slash';
import { Whiteboard, type WhiteboardOptions } from './extensions/whiteboard';
import { insertPastedImages } from './paste';

interface EditorProps {
  content: TiptapDoc;
  onChange: (doc: TiptapDoc) => void;
  /** Called for Ctrl/Cmd+S so the page can flush pending autosave work. */
  onSave?: () => void;
  /** Document id; needed to upload assets pasted into the editor. */
  nodeId?: string;
  /** Boards belonging to this document, used to name and refresh cards. */
  boards?: BoardSummary[];
  /** Creates a board and returns it; the editor inserts the node and opens it. */
  onInsertWhiteboard?: () => Promise<BoardSummary | null>;
  onOpenBoard?: (boardId: string) => void;
  onRenameBoard?: (boardId: string, name: string) => void | Promise<void>;
  onDeleteBoard?: (boardId: string) => void | Promise<void>;
}

/** Rich text document body. The title lives in `nodes.title`, not in this JSON. */
export function Editor({
  content,
  onChange,
  onSave,
  nodeId,
  boards,
  onInsertWhiteboard,
  onOpenBoard,
  onRenameBoard,
  onDeleteBoard,
}: EditorProps) {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const nodeIdRef = useRef(nodeId);
  nodeIdRef.current = nodeId;
  const onInsertWhiteboardRef = useRef(onInsertWhiteboard);
  onInsertWhiteboardRef.current = onInsertWhiteboard;
  const onOpenBoardRef = useRef(onOpenBoard);
  onOpenBoardRef.current = onOpenBoard;
  const onRenameBoardRef = useRef(onRenameBoard);
  onRenameBoardRef.current = onRenameBoard;
  const onDeleteBoardRef = useRef(onDeleteBoard);
  onDeleteBoardRef.current = onDeleteBoard;
  const editorRef = useRef<TiptapEditor | null>(null);

  /** Create the board, insert a card at the cursor, then open the editor. */
  const insertWhiteboard = useCallback(async (target: TiptapEditor) => {
    const board = await onInsertWhiteboardRef.current?.();
    if (!board) return;
    target
      .chain()
      .focus()
      .insertContent({ type: 'whiteboard', attrs: { boardId: board.id, collapsed: false } })
      .run();
    onOpenBoardRef.current?.(board.id);
  }, []);

  const boardNames = useMemo(() => {
    const map: Record<string, BoardSummary> = {};
    for (const board of boards ?? []) map[board.id] = board;
    return map;
  }, [boards]);

  const extensions = useMemo(
    () => [
      ...editorExtensions,
      Whiteboard.configure({
        boardNames: {},
        onOpenBoard: (boardId: string) => onOpenBoardRef.current?.(boardId),
        onRenameBoard: (boardId: string, name: string) =>
          onRenameBoardRef.current?.(boardId, name),
        onDeleteBoard: (boardId: string) => onDeleteBoardRef.current?.(boardId),
      }),
      createSlashExtension({
        onInsertWhiteboard: (target) => {
          void insertWhiteboard(target);
        },
      }),
    ],
    [insertWhiteboard],
  );

  const editor = useEditor({
    extensions,
    content,
    onUpdate: ({ editor }) => onChange(editor.getJSON() as TiptapDoc),
    editorProps: {
      handleKeyDown: (_view, event) => {
        const mod = event.metaKey || event.ctrlKey;
        if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
          event.preventDefault();
          onSaveRef.current?.();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
          file.type.startsWith('image/'),
        );
        const id = nodeIdRef.current;
        const target = editorRef.current;
        if (!id || !target || files.length === 0) return false;

        event.preventDefault();
        void insertPastedImages(target, files, (file) => api.uploadAsset(id, file));
        return true;
      },
    },
  });

  useEffect(() => {
    editorRef.current = editor;
    if (editor && nodeId) {
      setAssetUploader(editor, (file) => api.uploadAsset(nodeId, file));
    }
  }, [editor, nodeId]);

  // Board metadata lives on the page, so a rename or a refreshed thumbnail has
  // to reach the already-mounted node views.
  useEffect(() => {
    if (!editor) return;
    const extension = editor.extensionManager.extensions.find((item) => item.name === 'whiteboard');
    if (extension) {
      (extension.options as WhiteboardOptions).boardNames = boardNames;
    }
    const storage = editor.storage.whiteboard;
    if (storage) storage.version += 1;
    editor.view.dispatch(editor.state.tr.setMeta('whiteboard:boards', true));
  }, [editor, boardNames]);

  return (
    <div className="doc-editor">
      <EditorContent editor={editor} />
    </div>
  );
}
