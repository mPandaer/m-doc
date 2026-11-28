import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import type { BoardSummary, TiptapDoc, TiptapNode } from '../../../shared/types';
import { api } from '../api/client';
import { editorExtensions } from './extensions';
import { createSlashExtension, setAssetUploader } from './extensions/slash';
import { Whiteboard } from './extensions/whiteboard';
import {
  applyCopiedReferences,
  collectHtmlReferenceIds,
  collectReferenceIds,
  insertPastedImages,
  neutralizeHtmlReferences,
  neutralizeReferences,
  rewriteHtmlReferences,
  type CollectedReferences,
  type CopiedReferences,
} from './paste';

interface CopiedResources {
  mapping: CopiedReferences;
  /** Fresh board summaries so the owning page can show the pasted cards. */
  boards: BoardSummary[];
}

/**
 * Copy every referenced board/asset exactly once for a cross-document paste.
 * The server returns the same id for same-document pastes and a fresh id (with
 * duplicated files) otherwise.
 *
 * Nothing is applied until every copy succeeds: a partial failure leaves the
 * paste to be neutralised by the caller instead of writing a mix of copies and
 * source references.
 */
async function copyReferencedResources(
  refs: CollectedReferences,
  targetNodeId: string,
): Promise<CopiedResources> {
  const boards: Record<string, string> = {};
  const assets: Record<string, string> = {};
  const summaries: BoardSummary[] = [];

  const boardDetails = await Promise.all(
    refs.boardIds.map((boardId) => api.copyBoard(boardId, targetNodeId)),
  );
  refs.boardIds.forEach((boardId, index) => {
    const detail = boardDetails[index];
    boards[boardId] = detail.id;
    summaries.push({ id: detail.id, name: detail.name, updatedAt: detail.updatedAt });
  });

  const assetDetails = await Promise.all(
    refs.assetIds.map((assetId) => api.copyAsset(assetId, targetNodeId)),
  );
  refs.assetIds.forEach((assetId, index) => {
    assets[assetId] = assetDetails[index].id;
  });

  return { mapping: { boards, assets }, boards: summaries };
}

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
  /** Reports a freshly copied board so the page can show its card at once. */
  onBoardCopied?: (board: BoardSummary) => void;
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
  onBoardCopied,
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
  const onBoardCopiedRef = useRef(onBoardCopied);
  onBoardCopiedRef.current = onBoardCopied;
  const editorRef = useRef<TiptapEditor | null>(null);
  const [pasteError, setPasteError] = useState(false);
  const pasteErrorTimer = useRef<number | null>(null);

  /** Non-blocking failure notice; it clears itself after a few seconds. */
  const showPasteError = useCallback(() => {
    setPasteError(true);
    if (pasteErrorTimer.current !== null) window.clearTimeout(pasteErrorTimer.current);
    pasteErrorTimer.current = window.setTimeout(() => {
      pasteErrorTimer.current = null;
      setPasteError(false);
    }, 4000);
  }, []);

  useEffect(
    () => () => {
      if (pasteErrorTimer.current !== null) window.clearTimeout(pasteErrorTimer.current);
    },
    [],
  );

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
      handlePaste: (_view, event, slice) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
          file.type.startsWith('image/'),
        );
        const id = nodeIdRef.current;
        const target = editorRef.current;
        if (!id || !target) return false;

        /** Existing image-file path: upload each file and insert it. */
        const uploadFiles = () => {
          if (files.length === 0) return false;
          event.preventDefault();
          void insertPastedImages(target, files, (file) => api.uploadAsset(id, file));
          return true;
        };

        const pastedDoc: TiptapDoc = {
          type: 'doc',
          content: slice.content.toJSON() as TiptapNode[],
        };
        let refs = collectReferenceIds(pastedDoc);
        let html = '';
        let fromHtml = false;
        if (refs.boardIds.length === 0 && refs.assetIds.length === 0) {
          // The slice can drop unknown content; fall back to the raw HTML.
          html = event.clipboardData?.getData('text/html') ?? '';
          if (html) {
            refs = collectHtmlReferenceIds(html);
            fromHtml = refs.boardIds.length > 0 || refs.assetIds.length > 0;
          }
          if (!fromHtml) return uploadFiles();
        }

        event.preventDefault();
        void (async () => {
          try {
            const { mapping, boards: copiedBoards } = await copyReferencedResources(refs, id);
            if (target.isDestroyed) return;
            // Surface the copied boards to the page before the nodes render, so
            // the pasted cards show their real name/thumbnail immediately.
            for (const board of copiedBoards) onBoardCopiedRef.current?.(board);
            if (fromHtml) {
              target.chain().focus().insertContent(rewriteHtmlReferences(html, mapping)).run();
            } else {
              const rewritten = applyCopiedReferences(pastedDoc, mapping);
              target.chain().focus().insertContent(rewritten.content ?? []).run();
            }
          } catch {
            if (target.isDestroyed) return;
            // The copy did not happen. Insert placeholders rather than writing
            // the original cross-document board/asset references.
            if (fromHtml) {
              target.chain().focus().insertContent(neutralizeHtmlReferences(html)).run();
            } else {
              const neutral = neutralizeReferences(pastedDoc);
              target.chain().focus().insertContent(neutral.content ?? []).run();
            }
            showPasteError();
          }
        })();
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
  // to reach the already-mounted node views. Tiptap 3's `extension.options`
  // getter returns a fresh object per read, so the mutable map lives in editor
  // storage; `version` tells subscribed node views to re-render.
  useEffect(() => {
    if (!editor) return;
    const storage = editor.storage.whiteboard;
    if (!storage) return;
    storage.boardNames = boardNames;
    storage.version += 1;
    editor.view.dispatch(editor.state.tr.setMeta('whiteboard:boards', true));
  }, [editor, boardNames]);

  return (
    <div className="doc-editor">
      {pasteError ? (
        <div className="doc-paste-error" role="status" aria-live="polite">
          复制失败，请重试
        </div>
      ) : null}
      <EditorContent editor={editor} />
    </div>
  );
}
