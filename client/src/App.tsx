import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';
import { LoginPage } from './auth/LoginPage';
import { AppShell } from './layout/AppShell';
import { DocPage } from './pages/DocPage';

function LibraryHome() {
  return (
    <div className="library-home">
      <h1>文档库</h1>
      <p>从左侧选择文档，或点击「新建文档」开始写作。</p>
    </div>
  );
}

/**
 * Remount `DocPage` when the route id changes. Autosave state (pending timer,
 * latest document) lives inside the page, so it must not survive a switch to a
 * different document.
 */
export function DocRoute() {
  const { id } = useParams<{ id: string }>();
  return <DocPage key={id} />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<AppShell />}>
          <Route path="/" element={<LibraryHome />} />
          <Route path="/doc/:id" element={<DocRoute />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
