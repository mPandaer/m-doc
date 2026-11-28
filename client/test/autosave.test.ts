// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useAutosave } from '../src/editor/useAutosave';
import { ApiError } from '../src/api/client';
import type { TiptapDoc } from '../../shared/types';

const doc = { type: 'doc', content: [] } as TiptapDoc;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('debounces saves and reports saved', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useAutosave(save, { delay: 800 }));
  act(() => result.current.schedule(doc));
  expect(result.current.status).toBe('saving');
  await act(async () => { await vi.advanceTimersByTimeAsync(799); });
  expect(save).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(save).toHaveBeenCalledWith(doc);
  expect(result.current.status).toBe('saved');
});

it('surfaces a conflict status', async () => {
  const save = vi.fn().mockRejectedValue(new ApiError(409, 'CONFLICT', '冲突'));
  const { result } = renderHook(() => useAutosave(save, { delay: 1 }));
  act(() => result.current.schedule(doc));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current.status).toBe('conflict');
});

it('retries a failed save before reporting an error', async () => {
  const save = vi.fn()
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce(undefined);
  const { result } = renderHook(() => useAutosave(save, { delay: 1, retries: 1 }));
  act(() => result.current.schedule(doc));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(save).toHaveBeenCalledTimes(2);
  expect(result.current.status).toBe('saved');
});

it('reports an error after exhausting retries', async () => {
  const save = vi.fn().mockRejectedValue(new Error('network'));
  const { result } = renderHook(() => useAutosave(save, { delay: 1, retries: 1 }));
  act(() => result.current.schedule(doc));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(save).toHaveBeenCalledTimes(2);
  expect(result.current.status).toBe('error');
});

it('flush saves the latest document immediately and cancels the debounce', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useAutosave(save, { delay: 800 }));
  const first: TiptapDoc = { type: 'doc', content: [{ type: 'paragraph' }] };
  const second: TiptapDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }],
  };
  act(() => result.current.schedule(first));
  act(() => result.current.schedule(second));

  await act(async () => {
    await result.current.flush();
  });

  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(second);
  expect(result.current.status).toBe('saved');
});

it('serializes an overlapping save behind the in-flight one', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Mirrors DocPage: the base only advances after the previous PUT resolves.
  let base = 10;
  const seenBases: number[] = [];
  const save = vi.fn(async (_doc: TiptapDoc) => {
    seenBases.push(base);
    await gate;
    base += 1;
  });

  const { result } = renderHook(() => useAutosave(save, { delay: 1 }));
  const first: TiptapDoc = { type: 'doc', content: [{ type: 'paragraph' }] };
  const second: TiptapDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'later' }] }],
  };

  act(() => result.current.schedule(first));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(seenBases).toEqual([10]);

  act(() => result.current.schedule(second));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  // The second save is queued, not started with the same base.
  expect(save).toHaveBeenCalledTimes(1);
  expect(seenBases).toEqual([10]);

  release();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

  expect(save).toHaveBeenCalledTimes(2);
  expect(seenBases).toEqual([10, 11]);
  expect(save.mock.calls[1][0]).toBe(second);
  expect(result.current.status).toBe('saved');
});

it('starts a keepalive save immediately while another save is in flight', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const save = vi
    .fn()
    .mockImplementationOnce(() => gate)
    .mockResolvedValueOnce(undefined);

  const { result } = renderHook(() => useAutosave(save, { delay: 1 }));
  const docForUnload: TiptapDoc = { type: 'doc', content: [{ type: 'paragraph' }] };

  act(() => result.current.schedule(docForUnload));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(save).toHaveBeenCalledTimes(1);

  // `beforeunload`: must not wait for the in-flight save.
  act(() => result.current.flushKeepalive());

  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1][0]).toBe(docForUnload);
  expect(save.mock.calls[1][1]).toEqual({ keepalive: true });

  release();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
});

it('flushOnUnmount saves the latest document after the hook unmounts', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const { result, unmount } = renderHook(() => useAutosave(save, { delay: 800 }));
  const latest: TiptapDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '未保存' }] }],
  };

  act(() => result.current.schedule(latest));
  const flushOnUnmount = result.current.flushOnUnmount;

  // The component is torn down before the debounce fires.
  unmount();
  flushOnUnmount();

  await act(async () => {
    await Promise.resolve();
  });
  expect(save).toHaveBeenCalledWith(latest);
});
