// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { LoginPage } from '../src/auth/LoginPage';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200, json: async () => ({ ok: true }),
  }));
});

afterEach(() => {
  cleanup();
});

it('submits the passcode and enters the app', async () => {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<div>文档库</div>} />
      </Routes>
    </MemoryRouter>
  );
  await userEvent.type(screen.getByPlaceholderText('访问口令'), 'test-password');
  await userEvent.click(screen.getByRole('button', { name: '进入' }));
  expect(await screen.findByText('文档库')).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith('/api/auth/login', expect.objectContaining({ method: 'POST' }));
});

it('shows the server error text instead of navigating when the passcode is wrong', async () => {
  vi.mocked(fetch).mockResolvedValueOnce({
    ok: false,
    status: 401,
    json: async () => ({ error: { code: 'UNAUTHORIZED', message: '访问口令错误' } }),
  } as unknown as Response);

  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<div>文档库</div>} />
      </Routes>
    </MemoryRouter>
  );
  await userEvent.type(screen.getByPlaceholderText('访问口令'), 'wrong-password');
  await userEvent.click(screen.getByRole('button', { name: '进入' }));

  expect(await screen.findByText('访问口令错误')).toBeTruthy();
  expect(screen.queryByText('文档库')).toBeNull();
});
