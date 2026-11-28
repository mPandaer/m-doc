// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { DocNode } from '../../shared/types';
import { api } from '../src/api/client';
import { DocRoute } from '../src/App';

// jsdom does not implement Selection.modify, which ProseMirror calls while
// syncing a selection after an edit.
if (typeof Selection.prototype.modify !== 'function') {
  Selection.prototype.modify = function () {};
}

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

const node: DocNode = {
  id: 'a',
  parentId: null,
  kind: 'doc',
  title: '文档 a',
  content: { type: 'doc', content: [{ type: 'paragraph' }] },
  schemaVersion: 1,
  updatedAt: 10,
  boards: [],
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    if (url === '/api/nodes/a') return Promise.resolve(jsonResponse(node));
    return Promise.resolve(jsonResponse({ updatedAt: 99 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  // jsdom's Blob has no `stream()`; use the plaintext save fallback.
  vi.stubGlobal('CompressionStream', undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Dispatch a paste whose clipboard only carries a whiteboard HTML fragment. */
function pasteWhiteboard(host: Element, boardId: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      types: ['text/html'],
      getData: (type: string) =>
        type === 'text/html' ? `<div data-whiteboard data-board-id="${boardId}"></div>` : '',
    },
  });
  fireEvent(host, event);
}

it('shows a pasted board card without reloading the document', async () => {
  vi.spyOn(api, 'copyBoard').mockResolvedValue({
    id: 'b2',
    nodeId: 'a',
    name: '复制白板',
    scene: '',
    updatedAt: 11,
  });

  render(
    <MemoryRouter initialEntries={['/doc/a']}>
      <Routes>
        <Route path="/doc/:id" element={<DocRoute />} />
      </Routes>
    </MemoryRouter>,
  );

  const host = await waitFor(() => {
    const editable = document.querySelector('.ProseMirror');
    if (!editable) throw new Error('editor not mounted');
    return editable;
  });

  pasteWhiteboard(host, 'b1');

  await waitFor(() => expect(api.copyBoard).toHaveBeenCalledWith('b1', 'a'));
  // The copied board is merged into the page's boards map, so the card renders
  // its real name instead of the 白板已删除 placeholder.
  expect(await screen.findByText('复制白板')).toBeTruthy();
  expect(screen.queryByText('白板已删除')).toBeNull();
});
