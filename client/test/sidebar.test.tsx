// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from '../src/layout/Sidebar';

const tree = [
  { id: 'f1', parentId: null, kind: 'folder', title: '产品设计', updatedAt: 1, children: [
    { id: 'd1', parentId: 'f1', kind: 'doc', title: 'M-DOC 产品设计', updatedAt: 2, children: [] },
  ] },
  { id: 'd2', parentId: null, kind: 'doc', title: '随手记', updatedAt: 3, children: [] },
];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/tree') return Promise.resolve({ ok: true, status: 200, json: async () => tree });
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'new' }) });
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('renders nested nodes and filters by title', async () => {
  render(<MemoryRouter><Sidebar activeId="d1" onSelect={() => {}} /></MemoryRouter>);
  expect(await screen.findByText('M-DOC 产品设计')).toBeTruthy();
  expect(screen.getByText('随手记')).toBeTruthy();
  await userEvent.type(screen.getByPlaceholderText('搜索文档'), '随手');
  expect(screen.queryByText('M-DOC 产品设计')).toBeNull();
  expect(screen.getByText('随手记')).toBeTruthy();
});

it('creates a document from the sidebar', async () => {
  render(<MemoryRouter><Sidebar activeId={null} onSelect={() => {}} /></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: '新建文档' }));
  expect(fetch).toHaveBeenCalledWith('/api/nodes', expect.objectContaining({ method: 'POST' }));
});
