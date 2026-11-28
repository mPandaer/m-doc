import { BrowserRouter, Route, Routes } from 'react-router-dom';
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

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<AppShell />}>
          <Route path="/" element={<LibraryHome />} />
          <Route path="/doc/:id" element={<DocPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
