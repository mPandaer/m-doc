import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { downloadBlob } from '../lib/download';

export type ExportFormat = 'md' | 'html';

interface ExportMenuProps {
  nodeId: string;
  /** Current document title; used verbatim in the downloaded file name. */
  title: string;
}

/** `导出` button with a menu offering Markdown and HTML zip downloads. */
export function ExportMenu({ nodeId, title }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);

  async function exportAs(format: ExportFormat) {
    setOpen(false);
    setFailed(false);
    setBusy(true);
    try {
      const blob = await api.exportNode(nodeId, format);
      downloadBlob(blob, `${title}-${format}.zip`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="export-menu">
      <button
        type="button"
        className="export-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
      >
        导出
      </button>
      {open ? (
        <div className="export-menu-list" role="menu" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            role="menuitem"
            className="export-menu-item"
            onClick={() => void exportAs('md')}
          >
            导出 Markdown
          </button>
          <button
            type="button"
            role="menuitem"
            className="export-menu-item"
            onClick={() => void exportAs('html')}
          >
            导出 HTML
          </button>
        </div>
      ) : null}
      {failed ? (
        <span className="export-error" role="alert">
          导出失败
        </span>
      ) : null}
    </div>
  );
}
