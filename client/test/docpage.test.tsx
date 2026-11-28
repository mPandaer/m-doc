// @vitest-environment jsdom
import { gunzipSync } from 'node:zlib';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import type { DocNode, TiptapDoc } from '../../shared/types';
import { DocRoute } from '../src/App';
import { draftStore } from '../src/editor/draftStore';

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
    if (url === '/api/nodes/c') return Promise.resolve(jsonResponse(docNode('c', '服务端C')));
    if (url === '/api/nodes/e') return Promise.resolve(jsonResponse(docNode('e', '服务端E')));
    return Promise.resolve(jsonResponse({ updatedAt: 99 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  // jsdom's Blob has no `stream()`, so force the plaintext save fallback that
  // gzipJson uses where CompressionStream is unavailable.
  vi.stubGlobal('CompressionStream', undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function putBodies(path: string): string[] {
  return fetchMock.mock.calls
    .filter(
      ([url, init]) =>
        url === path && (init as RequestInit | undefined)?.method === 'PUT',
    )
    .map(([, init]) => {
      const request = init as RequestInit;
      const body = request.body;
      if (typeof body === 'string') return body;
      return gunzipSync(Buffer.from(body as ArrayBuffer)).toString();
    });
}

it('persists the outgoing document when switching within the debounce', async () => {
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

  // Navigate within the 800 ms debounce window; the unmount must flush A.
  await user.click(screen.getByText('切换到B'));
  expect(await screen.findByText('内容B')).toBeTruthy();

  await waitFor(() => {
    const bodies = putBodies('/api/nodes/a/content');
    expect(bodies).toHaveLength(1);
    // The edit typed just before navigating is the content that reached A.
    expect(bodies[0]).toContain('"text":"X"');
  });
  // The outgoing edit must not leak into the new document.
  expect(putBodies('/api/nodes/b/content')).toEqual([]);
});

it('restores a newer local draft on mount and schedules a save', async () => {
  const store = await draftStore;
  await store.put({
    nodeId: 'c',
    content: content('草稿C'),
    baseUpdatedAt: 20,
    savedAt: Date.now(),
  });

  render(
    <MemoryRouter initialEntries={['/doc/c']}>
      <Routes>
        <Route path="/doc/:id" element={<DocRoute />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(await screen.findByText('草稿C')).toBeTruthy();
  // Restoring also schedules the save that will push the draft to the server.
  expect(screen.getByText('保存中…')).toBeTruthy();
});

it('ignores a draft that is older than the server content', async () => {
  const store = await draftStore;
  await store.put({
    nodeId: 'e',
    content: content('草稿E'),
    baseUpdatedAt: 5,
    savedAt: Date.now(),
  });

  render(
    <MemoryRouter initialEntries={['/doc/e']}>
      <Routes>
        <Route path="/doc/:id" element={<DocRoute />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(await screen.findByText('服务端E')).toBeTruthy();
  expect(screen.queryByText('草稿E')).toBeNull();
});
