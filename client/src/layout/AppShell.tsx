import { Outlet, useMatch, useNavigate } from 'react-router-dom';
import { Sidebar } from './Sidebar';

/**
 * Three-column application frame: a 240px document tree, the main column with
 * a 48px top bar, and a 210px right-hand outline slot.
 */
export function AppShell() {
  const navigate = useNavigate();
  const docMatch = useMatch('/doc/:id');
  const activeId = docMatch?.params.id ?? null;

  return (
    <div className="app-shell">
      <Sidebar
        activeId={activeId}
        onSelect={(id) => navigate(`/doc/${id}`)}
        onNavigateHome={() => navigate('/')}
      />
      <div className="app-body">
        <header className="app-topbar" />
        <div className="app-content">
          <main className="app-main">
            <Outlet />
          </main>
          <aside className="app-outline" aria-label="目录大纲" />
        </div>
      </div>
    </div>
  );
}
