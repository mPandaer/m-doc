import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { DocNode, TiptapDoc } from '../../../shared/types';
import { api, ApiError } from '../api/client';
import { Editor } from '../editor/Editor';
import { TitleInput } from '../editor/TitleInput';
import { useAutosave, type AutosaveStatus } from '../editor/useAutosave';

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

  const currentUpdatedAtRef = useRef(0);
  const conflictUpdatedAtRef = useRef<number | null>(null);
  /** Set by the unload handler so the last save uses `fetch` keepalive. */
  const keepaliveRef = useRef(false);

  const saveContent = useCallback(
    async (doc: TiptapDoc) => {
      if (!id) return;
      const keepalive = keepaliveRef.current;
      keepaliveRef.current = false;
      try {
        const { updatedAt } = await api.saveContent(id, doc, currentUpdatedAtRef.current, {
          keepalive,
        });
        currentUpdatedAtRef.current = updatedAt;
        conflictUpdatedAtRef.current = null;
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          conflictUpdatedAtRef.current = error.detail?.error.currentUpdatedAt ?? null;
        }
        throw error;
      }
    },
    [id],
  );

  const { status, schedule, flush, reset } = useAutosave(saveContent);

  useEffect(() => {
    if (!id) {
      setState({ status: 'error', message: '文档不存在' });
      return;
    }

    let cancelled = false;
    setState({ status: 'loading' });

    api
      .getNode(id)
      .then((node) => {
        if (cancelled) return;
        currentUpdatedAtRef.current = node.updatedAt;
        conflictUpdatedAtRef.current = null;
        setDocJson(node.content ?? EMPTY_DOC);
        setState({ status: 'ready', node });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const missing = error instanceof ApiError && error.status === 404;
        setState({ status: 'error', message: missing ? '文档不存在' : '文档加载失败' });
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  // Ctrl/Cmd+S in the editor flushes pending autosave work.
  const flushNow = useCallback(() => {
    void flush();
  }, [flush]);

  useEffect(() => {
    if (!id) return;
    const handleBeforeUnload = () => {
      keepaliveRef.current = true;
      void flush();
      // `flush` only calls the save when work is pending; clear the flag again
      // so a later normal save cannot inherit keepalive by accident.
      queueMicrotask(() => {
        keepaliveRef.current = false;
      });
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [id, flush]);

  const handleEditorChange = useCallback(
    (doc: TiptapDoc) => {
      setDocJson(doc);
      schedule(doc);
    },
    [schedule],
  );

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
      <Editor
        key={editorKey}
        content={docJson}
        onChange={handleEditorChange}
        onSave={flushNow}
      />
    </article>
  );
}
