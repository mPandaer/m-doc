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

function renderDoc(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/doc/${id}`]}>
      <Routes>
        <Route path="/doc/:id" element={<DocRoute />} />
      </Routes>
    </MemoryRouter>,
  );
}

it('writes the draft once per save, not on every keystroke', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  await store.clear('a');
  const putSpy = vi.spyOn(store, 'put');

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  const editable = document.querySelector('.tiptap') as HTMLElement;
  await user.click(editable);
  await user.type(editable, 'X');

  // The debounce has not fired yet: no draft write should have happened.
  expect(putSpy).not.toHaveBeenCalled();
  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1), { timeout: 2000 });
});

it('clears the draft after a successful save with no newer edit', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  await store.clear('a');

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  await user.click(document.querySelector('.tiptap') as HTMLElement);
  await user.type(document.querySelector('.tiptap') as HTMLElement, 'X');

  await waitFor(async () => {
    expect(await store.get('a')).toBeNull();
  }, { timeout: 2000 });
});

it('keeps the newest content and advanced base when an edit lands during a save', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  await store.clear('a');

  let putCount = 0;
  let resolvePut: ((value: Response) => void) | undefined;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === '/api/nodes/a' && (!init || !init.method)) {
      return Promise.resolve(jsonResponse(docNode('a', '内容A')));
    }
    if (url === '/api/nodes/a/content' && init?.method === 'PUT') {
      putCount += 1;
      if (putCount === 1) {
        return new Promise<Response>((resolve) => { resolvePut = resolve; });
      }
      // Later saves fail so they cannot clear the draft the first save rewrote.
      return Promise.reject(new Error('network'));
    }
    return Promise.resolve(jsonResponse({ updatedAt: 99 }));
  });

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  const editable = document.querySelector('.tiptap') as HTMLElement;
  await user.click(editable);
  await user.type(editable, 'X');

  await waitFor(() => expect(resolvePut).toBeTruthy(), { timeout: 2000 });
  await user.type(editable, 'Y');
  resolvePut!(jsonResponse({ updatedAt: 100 }));

  await waitFor(async () => {
    const draft = await store.get('a');
    expect(JSON.stringify(draft?.content)).toContain('Y');
    expect(draft?.baseUpdatedAt).toBe(100);
    // The follow-up save is debounced 800ms; this must pass before it can
    // write the draft itself, so it pins the success-time rewrite.
  }, { timeout: 600 });
});

it('still saves when the draft store write fails', async () => {
  const user = userEvent.setup({ delay: null });
  const store = await draftStore;
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('idb down'));

  renderDoc('a');
  expect(await screen.findByText('内容A')).toBeTruthy();
  const editable = document.querySelector('.tiptap') as HTMLElement;
  await user.click(editable);
  await user.type(editable, 'X');

  await waitFor(() => {
    expect(putBodies('/api/nodes/a/content')).toHaveLength(1);
  }, { timeout: 2000 });
  expect(putBodies('/api/nodes/a/content')[0]).toContain('"text":"X"');
});
