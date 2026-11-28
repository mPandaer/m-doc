import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { DocNode, TiptapDoc } from '../../../shared/types';
import { api, ApiError } from '../api/client';
import { Editor } from '../editor/Editor';
import { TitleInput } from '../editor/TitleInput';

type DocState =
  | { status: 'loading' }
  | { status: 'ready'; node: DocNode }
  | { status: 'error'; message: string };

const EMPTY_DOC: TiptapDoc = { type: 'doc', content: [{ type: 'paragraph' }] };

export function DocPage() {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<DocState>({ status: 'loading' });
  const [docJson, setDocJson] = useState<TiptapDoc>(EMPTY_DOC);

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

  return (
    <article className="doc-page">
      <TitleInput value={state.node.title} onCommit={commitTitle} />
      <Editor content={docJson} onChange={setDocJson} />
    </article>
  );
}
