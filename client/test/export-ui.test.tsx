// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExportMenu } from '../src/layout/ExportMenu';
import { api } from '../src/api/client';

vi.mock('../src/api/client', () => ({
  api: { exportNode: vi.fn(async () => new Blob(['zip'], { type: 'application/zip' })) },
}));

beforeEach(() => {
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
});

it('downloads a Markdown zip', async () => {
  render(<ExportMenu nodeId="d1" title="会议纪要" />);
  await userEvent.click(screen.getByRole('button', { name: '导出' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '导出 Markdown' }));
  expect(api.exportNode).toHaveBeenCalledWith('d1', 'md');
});
