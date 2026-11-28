// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BoardSummary, TiptapDoc } from '../../shared/types';
import { api } from '../src/api/client';
import { Editor } from '../src/editor/Editor';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Dispatch a paste whose clipboard only carries HTML. */
function pasteHtml(host: Element, html: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      types: ['text/html'],
      getData: (type: string) => (type === 'text/html' ? html : ''),
    },
  });
  fireEvent(host, event);
}

function renderEditor(
  onChange: (doc: TiptapDoc) => void,
  onBoardCopied?: (board: BoardSummary) => void,
) {
  const view = render(
    <Editor
      nodeId="target-doc"
      content={{ type: 'doc', content: [{ type: 'paragraph' }] }}
      onChange={onChange}
      onBoardCopied={onBoardCopied}
    />,
  );
  const host = view.container.querySelector('.ProseMirror');
  if (!host) throw new Error('editor not mounted');
  return host;
}

it('copies a pasted whiteboard and inserts the copied id', async () => {
  const copyBoard = vi
    .spyOn(api, 'copyBoard')
    .mockResolvedValue({ id: 'b2', nodeId: 'target-doc', name: '白板', scene: '', updatedAt: 1 });
  const onChange = vi.fn();
  const host = renderEditor(onChange);

  pasteHtml(host, '<div data-whiteboard data-board-id="b1"></div>');

  await waitFor(() => expect(onChange).toHaveBeenCalled());
  await waitFor(() =>
    expect(JSON.stringify((onChange.mock.calls.at(-1)?.[0] as TiptapDoc))).toContain(
      '"boardId":"b2"',
    ),
  );
  expect(copyBoard).toHaveBeenCalledTimes(1);
  expect(copyBoard).toHaveBeenCalledWith('b1', 'target-doc');
});

it('copies a pasted asset and rewrites its src', async () => {
  const copyAsset = vi
    .spyOn(api, 'copyAsset')
    .mockResolvedValue({ id: 'a2', url: '/api/assets/a2' });
  const onChange = vi.fn();
  const host = renderEditor(onChange);

  pasteHtml(host, '<img src="/api/assets/a1">');

  await waitFor(() =>
    expect(JSON.stringify((onChange.mock.calls.at(-1)?.[0] as TiptapDoc))).toContain(
      '/api/assets/a2',
    ),
  );
  expect(copyAsset).toHaveBeenCalledTimes(1);
  expect(copyAsset).toHaveBeenCalledWith('a1', 'target-doc');
});

it('reports a freshly copied board so the page can render it immediately', async () => {
  vi.spyOn(api, 'copyBoard').mockResolvedValue({
    id: 'b2',
    nodeId: 'target-doc',
    name: '复制白板',
    scene: '',
    updatedAt: 42,
  });
  const onBoardCopied = vi.fn();
  const host = renderEditor(vi.fn(), onBoardCopied);

  pasteHtml(host, '<div data-whiteboard data-board-id="b1"></div>');

  await waitFor(() =>
    expect(onBoardCopied).toHaveBeenCalledWith({ id: 'b2', name: '复制白板', updatedAt: 42 }),
  );
});

it('inserts placeholders and reports when copying fails', async () => {
  vi.spyOn(api, 'copyBoard').mockRejectedValue(new Error('boom'));
  const onChange = vi.fn();
  const host = renderEditor(onChange);

  pasteHtml(host, '<div data-whiteboard data-board-id="b1"></div>');

  await waitFor(() => expect(screen.getByText('复制失败，请重试')).toBeTruthy());
  await waitFor(() => {
    const json = JSON.stringify(onChange.mock.calls.at(-1)?.[0] as TiptapDoc);
    // A placeholder whiteboard node is kept, but never the source board id.
    expect(json).toContain('"type":"whiteboard"');
    expect(json).not.toContain('b1');
  });
});
