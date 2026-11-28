// @vitest-environment jsdom
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhiteboardModal } from '../src/editor/WhiteboardModal';
import { api } from '../src/api/client';

vi.mock('@excalidraw/excalidraw', () => ({
  Excalidraw: () => <div data-testid="board-canvas" />,
  exportToBlob: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}));

vi.mock('../src/api/client', () => ({
  api: {
    getBoard: vi.fn(async () => ({ id: 'b1', nodeId: 'd1', name: 'B', scene: '{"elements":[]}', updatedAt: 1 })),
    listBoardFiles: vi.fn(async () => []),
    getBoardFile: vi.fn(),
    updateBoard: vi.fn(async () => ({})),
    uploadBoardFile: vi.fn(async () => undefined),
    putThumbnail: vi.fn(async () => undefined),
  },
}));

beforeEach(() => vi.clearAllMocks());

it('saves the scene and thumbnail on close', async () => {
  render(<WhiteboardModal boardId="b1" name="B" onClose={vi.fn()} onRenamed={vi.fn()} />);
  expect(await screen.findByTestId('board-canvas')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));
  expect(api.updateBoard).toHaveBeenCalled();
  expect(api.putThumbnail).toHaveBeenCalledWith('b1', expect.any(Blob));
});
