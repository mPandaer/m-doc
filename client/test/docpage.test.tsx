// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import type { DocNode, TiptapDoc } from '../../shared/types';
import { DocRoute } from '../src/App';

const content = (text: string): TiptapDoc => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const docNode = (id: string, text: string): DocNode => ({
  id,
  parentId: null,
  kind: 'doc',
  title: `文档 ${id}`,
  content: content(text),
  schemaVersion: 1,
  updatedAt: id === 'a' ? 10 : 20,
  boards: [],
});

let fetchMock: ReturnType<typeof vi.fn>;

// jsdom does not implement Selection.modify, which ProseMirror calls while
// syncing a selection after an edit.
if (typeof Selection.prototype.modify !== 'function') {
  Selection.prototype.modify = function () {};
}

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    if (url === '/api/nodes/a') return Promise.resolve(jsonResponse(docNode('a', '内容A')));
    if (url === '/api/nodes/b') return Promise.resolve(jsonResponse(docNode('b', '内容B')));
    return Promise.resolve(jsonResponse({ updatedAt: 99 }));
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('cancels a pending autosave when switching documents', async () => {
  const user = userEvent.setup({ delay: null });

  render(
    <MemoryRouter initialEntries={['/doc/a']}>
      <Routes>
        <Route
          path="/doc/:id"
          element={
            <>
              <Link to="/doc/b">切换到B</Link>
              <DocRoute />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

  expect(await screen.findByText('内容A')).toBeTruthy();

  const editable = document.querySelector('.tiptap');
  expect(editable).toBeTruthy();
  await user.click(editable as HTMLElement);
  await user.type(editable as HTMLElement, 'X');
  // The edit scheduled a debounced save.
  expect(screen.getByText('保存中…')).toBeTruthy();

  // Navigate within the 800 ms debounce window.
  await user.click(screen.getByText('切换到B'));
  expect(await screen.findByText('内容B')).toBeTruthy();

  // Past the point where document A's debounce would have fired.
  await new Promise((resolve) => setTimeout(resolve, 900));

  const puts = fetchMock.mock.calls.filter(
    ([, init]) => (init as RequestInit | undefined)?.method === 'PUT',
  );
  expect(puts).toEqual([]);
});
