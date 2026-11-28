// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WhiteboardCard } from '../src/editor/WhiteboardCard';

it('renders the thumbnail and opens on double click', () => {
  const onOpen = vi.fn();
  render(
    <WhiteboardCard boardId="b1" name="方案草图" collapsed={false} updatedAt={2}
      onOpen={onOpen} onToggle={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />
  );
  expect(screen.getByText('方案草图')).toBeTruthy();
  const img = screen.getByRole('img');
  expect(img.getAttribute('src')).toBe('/api/boards/b1/thumbnail?v=2');
  fireEvent.doubleClick(img);
  expect(onOpen).toHaveBeenCalledWith('b1');
});
