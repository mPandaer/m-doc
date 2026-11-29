import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import type { BoardSummary, DocNode, TiptapDoc } from '../../../shared/types';
import { api, ApiError } from '../api/client';
import { draftStore, isDraftNewer } from '../editor/draftStore';
import { Editor } from '../editor/Editor';
import { extractHeadings } from '../editor/outline';
import { TitleInput } from '../editor/TitleInput';
import { useAutosave, type AutosaveStatus, type SaveOptions } from '../editor/useAutosave';
import { WhiteboardModal } from '../editor/WhiteboardModal';
import type { ShellOutlineContext } from '../layout/AppShell';
import { ExportMenu } from '../layout/ExportMenu';
import { Outline } from '../layout/Outline';

type DocState =
  | { status: 'loading' }
  | { status: 'ready'; node: DocNode }
  | { status: 'error'; message: string };

const EMPTY_DOC: TiptapDoc = { type: 'doc', content: [{ type: 'paragraph' }] };

const STATUS_LABELS: Partial<Record<AutosaveStatus, string>> = {
  saving: '保存中…',
  saved: '已保存',
  error: '保存失败',
};

export function DocPage() {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<DocState>({ status: 'loading' });
  const [docJson, setDocJson] = useState<TiptapDoc>(EMPTY_DOC);
  /** Remount key: the editor ignores later `content` prop changes. */
  const [editorKey, setEditorKey] = useState(0);
  /** Board whose fullscreen editor is open, if any. */
  const [openBoardId, setOpenBoardId] = useState<string | null>(null);

  const updateBoards = useCallback(
    (updater: (boards: BoardSummary[]) => BoardSummary[]) => {
      setState((prev) =>
        prev.status === 'ready'
          ? { status: 'ready', node: { ...prev.node, boards: updater(prev.node.boards ?? []) } }
          : prev,
      );
    },
    [],
  );

  /** Slash 白板: create the board; the editor inserts the card and opens it. */
  const createWhiteboard = useCallback(async (): Promise<BoardSummary | null> => {
    if (!id) return null;
    try {
      const board = await api.createBoard(id, '白板 · 未命名');
      const summary: BoardSummary = {
        id: board.id,
        name: board.name,
        updatedAt: board.updatedAt,
      };
      updateBoards((boards) => [...boards, summary]);
      return summary;
    } catch {
      return null;
    }
  }, [id, updateBoards]);

  const renameBoard = useCallback(
    async (boardId: string, name: string) => {
      const updated = await api.updateBoard(boardId, { name });
      updateBoards((boards) =>
        boards.map((board) =>
          board.id === boardId
            ? { id: board.id, name: updated.name, updatedAt: updated.updatedAt }
            : board,
        ),
      );
    },
    [updateBoards],
  );

  /**
   * Merge a board copied in by a cross-document paste. Without this the page
   * keeps its stale `boards` list and the new card renders 白板已删除.
   */
  const registerCopiedBoard = useCallback(
    (board: BoardSummary) => {
      updateBoards((boards) => {
        const index = boards.findIndex((item) => item.id === board.id);
        if (index === -1) return [...boards, board];
        const next = boards.slice();
        next[index] = board;
        return next;
      });
    },
    [updateBoards],
  );

  const deleteBoard = useCallback(
    async (boardId: string) => {
      await api.deleteBoard(boardId);
      updateBoards((boards) => boards.filter((board) => board.id !== boardId));
    },
    [updateBoards],
  );

  const closeBoard = useCallback(
    (boardId: string) => {
      setOpenBoardId(null);
      // The thumbnail was rewritten on close; bust the card's image cache.
      updateBoards((boards) =>
        boards.map((board) =>
          board.id === boardId ? { ...board, updatedAt: Date.now() } : board,
        ),
      );
    },
    [updateBoards],
  );

  const renameOpenBoard = useCallback(
    (name: string) => {
      if (!openBoardId) return;
      updateBoards((boards) =>
        boards.map((board) => (board.id === openBoardId ? { ...board, name } : board)),
      );
    },
    [openBoardId, updateBoards],
  );

  const currentUpdatedAtRef = useRef(0);
  const conflictUpdatedAtRef = useRef<number | null>(null);
  /** Latest editor snapshot, so pagehide can persist it synchronously. */
  const latestDocRef = useRef<TiptapDoc>(EMPTY_DOC);
  /** True while the latest snapshot has not been confirmed by the server. */
  const dirtyRef = useRef(false);

  const saveContent = useCallback(
    async (doc: TiptapDoc, saveOptions?: SaveOptions) => {
      if (!id) return;
      // The draft follows the save cycle: one write before the real request, so
      // a crash mid-save still leaves the newest snapshot on disk. Keepalive
      // calls are already paired with an immediate draft write on beforeunload.
      if (!saveOptions?.keepalive) {
        try {
          const store = await draftStore;
          await store.put({
            nodeId: id,
            content: doc,
            baseUpdatedAt: currentUpdatedAtRef.current,
            savedAt: Date.now(),
          });
        } catch {
          // Draft persistence is best-effort; the save must still proceed.
        }
      }
      try {
        const { updatedAt } = await api.saveContent(
          id,
          doc,
          currentUpdatedAtRef.current,
          { keepalive: saveOptions?.keepalive },
        );
        currentUpdatedAtRef.current = updatedAt;
        conflictUpdatedAtRef.current = null;
        try {
          const store = await draftStore;
          if (latestDocRef.current === doc) {
            dirtyRef.current = false;
            await store.clear(id);
          } else {
            // A newer edit landed while this save was in flight: rewrite the
            // draft against the advanced version so reload restores it.
            await store.put({
              nodeId: id,
              content: latestDocRef.current,
              baseUpdatedAt: updatedAt,
              savedAt: Date.now(),
            });
          }
        } catch {
          // A failed clear/rewrite leaves a comparable draft; the next load decides.
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          conflictUpdatedAtRef.current = error.detail?.error.currentUpdatedAt ?? null;
        }
        throw error;
      }
    },
    [id],
  );

  const { status, schedule, flush, flushKeepalive, flushOnUnmount, reset } =
    useAutosave(saveContent);

  useEffect(() => {
    if (!id) {
      setState({ status: 'error', message: '文档不存在' });
      return;
    }

    let cancelled = false;
    setState({ status: 'loading' });

    void (async () => {
      try {
        const node = await api.getNode(id);
        if (cancelled) return;

        let content = node.content ?? EMPTY_DOC;
        let restored = false;
        try {
          // A draft written before a refresh/close is the real unload backstop
          // (the keepalive PUT is capped by the browser). Restore it only when
          // it sits on top of the server's current version.
          const store = await draftStore;
          const draft = await store.get(id);
          if (draft && isDraftNewer(draft, node.updatedAt)) {
            content = draft.content;
            currentUpdatedAtRef.current = draft.baseUpdatedAt;
            restored = true;
          }
        } catch {
          // IndexedDB unavailable: fall back to the server copy.
        }
        if (cancelled) return;

        if (!restored) currentUpdatedAtRef.current = node.updatedAt;
        conflictUpdatedAtRef.current = null;
        latestDocRef.current = content;
        dirtyRef.current = restored;
        setDocJson(content);
        setState({ status: 'ready', node });
        if (restored) schedule(content);
      } catch (error) {
        if (cancelled) return;
        const missing = error instanceof ApiError && error.status === 404;
        setState({ status: 'error', message: missing ? '文档不存在' : '文档加载失败' });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id, schedule]);

  // Ctrl/Cmd+S in the editor flushes pending autosave work.
  const flushNow = useCallback(() => {
    void flush();
  }, [flush]);

  // A document change must never let a pending save from the previous
  // document target the new one. The outgoing page flushes its own pending save
  // on unmount (below), before this remounted page has anything scheduled.
  useEffect(() => {
    reset();
  }, [id, reset]);

  /** Snapshot the latest editor JSON into the IndexedDB draft cache. */
  const persistDraft = useCallback(() => {
    if (!id || !dirtyRef.current) return;
    const doc = latestDocRef.current;
    void draftStore
      .then((store) =>
        store.put({
          nodeId: id,
          content: doc,
          baseUpdatedAt: currentUpdatedAtRef.current,
          savedAt: Date.now(),
        }),
      )
      .catch(() => undefined);
  }, [id]);

  // Flush a pending debounced save before the page is unmounted. The save
  // closure is bound to this page's id, so it writes the outgoing document.
  const flushOnUnmountRef = useRef(flushOnUnmount);
  flushOnUnmountRef.current = flushOnUnmount;
  useEffect(
    () => () => {
      flushOnUnmountRef.current();
    },
    [],
  );

  useEffect(() => {
    if (!id) return;
    const handleBeforeUnload = () => {
      // Start the keepalive PUT immediately (best-effort; browsers cap the
      // keepalive body at ~64 KB) and cache the draft as the real backstop.
      flushKeepalive();
      persistDraft();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', persistDraft);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', persistDraft);
    };
  }, [id, flushKeepalive, persistDraft]);

  const handleEditorChange = useCallback(
    (doc: TiptapDoc) => {
      latestDocRef.current = doc;
      dirtyRef.current = true;
      setDocJson(doc);
      schedule(doc);
    },
    [schedule],
  );

  // Outline: headings come from the JSON; scroll targets come from the editor DOM.
  const shell = useOutletContext<ShellOutlineContext | undefined>();
  const headings = useMemo(() => extractHeadings(docJson), [docJson]);
  const [activeIndex, setActiveIndex] = useState(0);
  const editorHostRef = useRef<HTMLDivElement>(null);
  const headingSignature = headings
    .map((heading) => `${heading.level}:${heading.text}`)
    .join('\n');

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;
    const nodes = Array.from(host.querySelectorAll<HTMLElement>('h1,h2,h3'));
    if (nodes.length === 0) {
      setActiveIndex(0);
      return;
    }
    setActiveIndex((prev) => (prev < nodes.length ? prev : 0));

    const updateActive = (next: number) => {
      setActiveIndex((prev) => (prev === next ? prev : next));
    };
    const scrollContainer = host.closest<HTMLElement>('.app-main');

    // jsdom (and very old browsers) have no IntersectionObserver.
    if (typeof IntersectionObserver === 'undefined') {
      const handleScroll = () => {
        const containerTop = scrollContainer?.getBoundingClientRect().top ?? 0;
        let next = 0;
        nodes.forEach((node, index) => {
          if (node.getBoundingClientRect().top - containerTop <= 80) next = index;
        });
        updateActive(next);
      };
      handleScroll();
      window.addEventListener('scroll', handleScroll, true);
      return () => window.removeEventListener('scroll', handleScroll, true);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .map((entry) => nodes.indexOf(entry.target as HTMLElement))
          .filter((index) => index >= 0);
        if (visible.length > 0) updateActive(Math.min(...visible));
      },
      { root: scrollContainer, rootMargin: '0px 0px -70% 0px' },
    );
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [headingSignature, editorKey, state.status]);

  const jumpToHeading = useCallback((index: number) => {
    const node = editorHostRef.current?.querySelectorAll<HTMLElement>('h1,h2,h3')[index];
    setActiveIndex(index);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  if (state.status === 'loading') {
    return <div className="doc-status">加载中…</div>;
  }

  if (state.status === 'error') {
    return (
      <div className="doc-status doc-not-found">
        <p>{state.message}</p>
        <Link className="doc-back-link" to="/">
          返回文档库
        </Link>
      </div>
    );
  }

  const commitTitle = async (title: string) => {
    if (!id) return;
    await api.updateNode(id, { title });
    setState((prev) =>
      prev.status === 'ready' ? { status: 'ready', node: { ...prev.node, title } } : prev,
    );
  };

  /** 刷新: load the other tab's version and remount the editor with it. */
  const refreshFromServer = async () => {
    if (!id) return;
    try {
      const node = await api.getNode(id);
      currentUpdatedAtRef.current = node.updatedAt;
      conflictUpdatedAtRef.current = null;
      setDocJson(node.content ?? EMPTY_DOC);
      setState({ status: 'ready', node });
      setEditorKey((key) => key + 1);
      reset();
    } catch {
      // Keep the conflict banner; the user can retry.
    }
  };

  /**
   * 覆盖: keep the local editor content, but base the retry on the server's
   * current version. Remount so the editor picks up the local doc as its
   * starting `content` instead of ignoring the prop change.
   */
  const overwrite = async () => {
    let base = conflictUpdatedAtRef.current;
    if (base === null && id) {
      try {
        base = (await api.getNode(id)).updatedAt;
      } catch {
        return;
      }
    }
    if (base !== null) currentUpdatedAtRef.current = base;
    conflictUpdatedAtRef.current = null;
    setEditorKey((key) => key + 1);
    await flush();
  };

  return (
    <article className="doc-page">
      <div className="doc-topbar">
        <span className="doc-save-status" role="status" aria-live="polite">
          {STATUS_LABELS[status] ?? ''}
        </span>
      </div>

      {status === 'conflict' && (
        <div className="doc-conflict-banner" role="alert">
          <span className="doc-conflict-message">另一个标签页已更新</span>
          <button
            type="button"
            className="doc-conflict-action"
            onClick={() => void refreshFromServer()}
          >
            刷新
          </button>
          <button type="button" className="doc-conflict-action" onClick={() => void overwrite()}>
            覆盖
          </button>
        </div>
      )}

      <TitleInput value={state.node.title} onCommit={commitTitle} />
      <div className="doc-editor-host" ref={editorHostRef}>
        <Editor
          key={editorKey}
          nodeId={id}
          content={docJson}
          onChange={handleEditorChange}
          onSave={flushNow}
          boards={state.node.boards ?? []}
          onInsertWhiteboard={createWhiteboard}
          onOpenBoard={setOpenBoardId}
          onRenameBoard={renameBoard}
          onDeleteBoard={deleteBoard}
          onBoardCopied={registerCopiedBoard}
        />
      </div>

      {openBoardId && (
        <WhiteboardModal
          boardId={openBoardId}
          name={
            state.node.boards?.find((board) => board.id === openBoardId)?.name ?? '白板'
          }
          onClose={() => closeBoard(openBoardId)}
          onRenamed={renameOpenBoard}
        />
      )}

      {shell?.exportSlot &&
        id &&
        createPortal(
          <ExportMenu nodeId={id} title={state.node.title} />,
          shell.exportSlot,
        )}

      {shell?.outlineSlot &&
        createPortal(
          <Outline
            headings={headings}
            activeIndex={activeIndex}
            onJump={jumpToHeading}
            collapsed={shell.outlineCollapsed}
            onToggle={shell.toggleOutline}
          />,
          shell.outlineSlot,
        )}
    </article>
  );
}
