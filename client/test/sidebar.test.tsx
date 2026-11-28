// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { TreeNode } from '../../shared/types';
import { Sidebar } from '../src/layout/Sidebar';

const tree: TreeNode[] = [
  { id: 'f1', parentId: null, kind: 'folder', title: '产品设计', updatedAt: 1, children: [
    { id: 'd1', parentId: 'f1', kind: 'doc', title: 'M-DOC 产品设计', updatedAt: 2, children: [] },
  ] },
  { id: 'd2', parentId: null, kind: 'doc', title: '随手记', updatedAt: 3, children: [] },
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    if (url === '/api/tree') return Promise.resolve({ ok: true, status: 200, json: async () => tree });
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'new' }) });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('renders nested nodes and filters by title', async () => {
  render(<MemoryRouter><Sidebar activeId="d1" onSelect={() => {}} onNavigateHome={() => {}} /></MemoryRouter>);
  expect(await screen.findByText('M-DOC 产品设计')).toBeTruthy();
  expect(screen.getByText('随手记')).toBeTruthy();
  await userEvent.type(screen.getByPlaceholderText('搜索文档'), '随手');
  expect(screen.queryByText('M-DOC 产品设计')).toBeNull();
  expect(screen.getByText('随手记')).toBeTruthy();
});

it('creates a document from the sidebar', async () => {
  render(<MemoryRouter><Sidebar activeId={null} onSelect={() => {}} onNavigateHome={() => {}} /></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: '新建文档' }));
  expect(fetch).toHaveBeenCalledWith('/api/nodes', expect.objectContaining({ method: 'POST' }));
});

function createdNodes(): Array<Record<string, unknown>> {
  return fetchMock.mock.calls
    .filter(
      ([url, init]) =>
        url === '/api/nodes' && (init as RequestInit | undefined)?.method === 'POST',
    )
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

it('creates a root folder from the sidebar', async () => {
  render(<MemoryRouter><Sidebar activeId={null} onSelect={() => {}} onNavigateHome={() => {}} /></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: '新建文件夹' }));
  await waitFor(() =>
    expect(createdNodes()).toContainEqual(
      expect.objectContaining({ parentId: null, kind: 'folder' }),
    ),
  );
});

it('creates a folder inside a folder from the row menu', async () => {
  render(<MemoryRouter><Sidebar activeId={null} onSelect={() => {}} onNavigateHome={() => {}} /></MemoryRouter>);
  await screen.findByText('产品设计');
  await userEvent.click(screen.getByRole('button', { name: '产品设计 更多操作' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '新建子文件夹' }));
  await waitFor(() =>
    expect(createdNodes()).toContainEqual(
      expect.objectContaining({ parentId: 'f1', kind: 'folder' }),
    ),
  );
});

it('creates a document inside a folder and opens it', async () => {
  const onSelect = vi.fn();
  render(
    <MemoryRouter>
      <Sidebar activeId={null} onSelect={onSelect} onNavigateHome={() => {}} />
    </MemoryRouter>,
  );
  await screen.findByText('产品设计');
  await userEvent.click(screen.getByRole('button', { name: '产品设计 更多操作' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '新建子文档' }));
  await waitFor(() =>
    expect(createdNodes()).toContainEqual(
      expect.objectContaining({ parentId: 'f1', kind: 'doc' }),
    ),
  );
  await waitFor(() => expect(onSelect).toHaveBeenCalledWith('new'));
});

it('navigates home when deleting the folder that contains the active document', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const onNavigateHome = vi.fn();
  render(
    <MemoryRouter>
      <Sidebar activeId="d1" onSelect={() => {}} onNavigateHome={onNavigateHome} />
    </MemoryRouter>,
  );

  await screen.findByText('产品设计');
  await userEvent.click(screen.getByRole('button', { name: '产品设计 更多操作' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '删除' }));

  await waitFor(() => expect(onNavigateHome).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledWith('/api/nodes/f1', expect.objectContaining({ method: 'DELETE' }));
});

it('does not navigate home when deleting a different document', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  let currentTree = tree;
  fetchMock.mockImplementation((url: string) => {
    if (url === '/api/tree') {
      return Promise.resolve({ ok: true, status: 200, json: async () => currentTree });
    }
    if (url === '/api/nodes/d2') {
      currentTree = tree.filter((node) => node.id !== 'd2');
      return Promise.resolve({ ok: true, status: 204, json: async () => null });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'new' }) });
  });

  const onNavigateHome = vi.fn();
  render(
    <MemoryRouter>
      <Sidebar activeId="d1" onSelect={() => {}} onNavigateHome={onNavigateHome} />
    </MemoryRouter>,
  );

  await screen.findByText('随手记');
  await userEvent.click(screen.getByRole('button', { name: '随手记 更多操作' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '删除' }));

  // Wait for the reload that drops the deleted row, then confirm no navigation
  // was requested.
  await waitFor(() => expect(screen.queryByText('随手记')).toBeNull());
  expect(onNavigateHome).not.toHaveBeenCalled();
});

it('navigates home when the active document is filtered out of a deleted folder', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const searchTree: TreeNode[] = [
    { id: 'f2', parentId: null, kind: 'folder', title: '产品设计', updatedAt: 1, children: [
      { id: 'd3', parentId: 'f2', kind: 'doc', title: '产品文档', updatedAt: 2, children: [] },
      { id: 'd4', parentId: 'f2', kind: 'doc', title: '随手记', updatedAt: 3, children: [] },
    ] },
  ];
  fetchMock.mockImplementation((url: string) => {
    if (url === '/api/tree') {
      return Promise.resolve({ ok: true, status: 200, json: async () => searchTree });
    }
    return Promise.resolve({ ok: true, status: 204, json: async () => null });
  });

  const onNavigateHome = vi.fn();
  render(
    <MemoryRouter>
      <Sidebar activeId="d3" onSelect={() => {}} onNavigateHome={onNavigateHome} />
    </MemoryRouter>,
  );

  await screen.findByText('产品文档');
  await userEvent.type(screen.getByPlaceholderText('搜索文档'), '随手');
  // The folder survives only because a sibling matches; the active child is pruned.
  expect(screen.queryByText('产品文档')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '产品设计 更多操作' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '删除' }));

  await waitFor(() => expect(onNavigateHome).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledWith('/api/nodes/f2', expect.objectContaining({ method: 'DELETE' }));
});
