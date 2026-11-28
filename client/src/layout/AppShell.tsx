import { useCallback, useState } from 'react';
import { Outlet, useMatch, useNavigate } from 'react-router-dom';
import { persistOutlineCollapsed, readOutlineCollapsed } from './Outline';
import { Sidebar } from './Sidebar';

/** Outline wiring the shell offers the document page through the outlet. */
export interface ShellOutlineContext {
  /** The outline slot element; null while the panel is collapsed. */
  outlineSlot: HTMLElement | null;
  outlineCollapsed: boolean;
  toggleOutline: () => void;
  /** Top-bar slot the document page portals its export menu into. */
  exportSlot: HTMLElement | null;
}

/**
 * Three-column application frame: a 240px document tree, the main column with
 * a 48px top bar, and a 210px right-hand outline slot. The outline itself is
 * rendered by `DocPage` into `outlineSlot`, which the page receives through
 * the router outlet context.
 */
export function AppShell() {
  const navigate = useNavigate();
  const docMatch = useMatch('/doc/:id');
  const activeId = docMatch?.params.id ?? null;

  const [outlineCollapsed, setOutlineCollapsed] = useState(readOutlineCollapsed);
  const [outlineSlot, setOutlineSlot] = useState<HTMLElement | null>(null);
  const [exportSlot, setExportSlot] = useState<HTMLElement | null>(null);

  const toggleOutline = useCallback(() => {
    setOutlineCollapsed((collapsed) => !collapsed);
  }, []);

  // The top bar button only exists while the panel is collapsed; it expands.
  const expandOutline = useCallback(() => {
    persistOutlineCollapsed(false);
    setOutlineCollapsed(false);
  }, []);

  const outlineContext: ShellOutlineContext = {
    outlineSlot,
    outlineCollapsed,
    toggleOutline,
    exportSlot,
  };

  return (
    <div className="app-shell">
      <Sidebar
        activeId={activeId}
        onSelect={(id) => navigate(`/doc/${id}`)}
        onNavigateHome={() => navigate('/')}
      />
      <div className="app-body">
        <header className="app-topbar">
          {docMatch && <div className="app-topbar-export" ref={setExportSlot} />}
          {docMatch && outlineCollapsed && (
            <button type="button" className="app-topbar-outline" onClick={expandOutline}>
              ☰ 目录
            </button>
          )}
        </header>
        <div className="app-content">
          <main className="app-main">
            <Outlet context={outlineContext} />
          </main>
          {!outlineCollapsed && (
            <aside className="app-outline" aria-label="目录大纲" ref={setOutlineSlot} />
          )}
        </div>
      </div>
    </div>
  );
}
