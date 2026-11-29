// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { exportToBlob } from '@excalidraw/excalidraw';
import { WhiteboardModal } from '../src/editor/WhiteboardModal';
import { api } from '../src/api/client';

vi.mock('@excalidraw/excalidraw', () => ({
  Excalidraw: ({
    onChange,
  }: {
    onChange?: (
      elements: unknown[],
      appState: unknown,
      files: Record<string, unknown>,
    ) => void;
  }) => (
    <div data-testid="excalidraw-stub">
      <button
        type="button"
        onClick={() =>
          onChange?.([], {}, {
            'img-1': {
              id: 'img-1',
              mimeType: 'image/svg+xml',
              dataURL: 'data:image/svg+xml;base64,PHN2Zy8+',
              created: 1,
            },
          })
        }
      >
        触发文件
      </button>
    </div>
  ),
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
afterEach(cleanup);

function renderModal(onClose = vi.fn()) {
  render(<WhiteboardModal boardId="b1" name="B" onClose={onClose} onRenamed={vi.fn()} />);
  return onClose;
}

it('renders the production canvas wrapper and saves the scene and thumbnail on close', async () => {
  const onClose = renderModal();
  expect(await screen.findByTestId('excalidraw-stub')).toBeTruthy();
  expect(screen.getByTestId('board-canvas')).toBeTruthy();

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));
  expect(api.updateBoard).toHaveBeenCalled();
  expect(api.putThumbnail).toHaveBeenCalledWith('b1', expect.any(Blob));
  expect(onClose).toHaveBeenCalled();
});

it('skips a permanently rejected (415) image but still saves the scene and closes', async () => {
  vi.mocked(api.uploadBoardFile).mockRejectedValueOnce(
    Object.assign(new Error('unsupported'), { status: 415 }),
  );
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '触发文件' }));
  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));

  expect(api.uploadBoardFile).toHaveBeenCalled();
  expect(api.updateBoard).toHaveBeenCalledWith('b1', { scene: expect.any(String) });
  expect(onClose).toHaveBeenCalled();
});

it('still closes when the thumbnail export fails', async () => {
  vi.mocked(exportToBlob).mockRejectedValueOnce(new Error('export failed'));
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));

  expect(api.updateBoard).toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});

it('keeps the modal open and offers a retry when the close save fails', async () => {
  vi.mocked(api.updateBoard).mockRejectedValueOnce(new Error('network'));
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));

  expect(onClose).not.toHaveBeenCalled();
  expect(await screen.findByText('白板保存失败，请重试')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '放弃修改' })).toBeTruthy();

  // 重试 flushes again; the second save succeeds and closes.
  await userEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it('discards unsaved changes and closes on 放弃修改', async () => {
  vi.mocked(api.updateBoard).mockRejectedValueOnce(new Error('network'));
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));
  await screen.findByText('白板保存失败，请重试');

  await userEvent.click(screen.getByRole('button', { name: '放弃修改' }));
  expect(onClose).toHaveBeenCalled();
});

it('clears a failed-close banner after a later background save succeeds', async () => {
  vi.mocked(api.updateBoard).mockRejectedValueOnce(new Error('network'));
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));
  expect(await screen.findByText('白板保存失败，请重试')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '放弃修改' })).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();

  // A later edit schedules a background save; the mock now succeeds.
  await userEvent.click(screen.getByRole('button', { name: '触发文件' }));
  await waitFor(() => expect(screen.queryByText('白板保存失败，请重试')).toBeNull(), {
    timeout: 2000,
  });
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  expect(screen.queryByRole('button', { name: '放弃修改' })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it('keeps the modal open when retry fails again', async () => {
  vi.mocked(api.updateBoard).mockRejectedValue(new Error('network'));
  const onClose = renderModal();
  await screen.findByTestId('excalidraw-stub');

  await userEvent.click(screen.getByRole('button', { name: '关闭白板' }));
  await screen.findByText('白板保存失败，请重试');
  await userEvent.click(screen.getByRole('button', { name: '重试' }));

  expect(await screen.findByText('白板保存失败，请重试')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});
