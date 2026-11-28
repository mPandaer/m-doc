import { describe, it, expect } from 'vitest';
import {
  createMemoryDraftStore,
  isDraftNewer,
  type DraftRecord,
} from '../src/editor/draftStore';

const draft = (nodeId: string, baseUpdatedAt: number): DraftRecord => ({
  nodeId,
  content: { type: 'doc', content: [] },
  baseUpdatedAt,
  savedAt: 1000,
});

describe('draft store', () => {
  it('writes, reads, and clears a draft per node', async () => {
    const store = createMemoryDraftStore();
    expect(await store.get('a')).toBeNull();

    await store.put(draft('a', 10));
    expect(await store.get('a')).toEqual(draft('a', 10));

    await store.clear('a');
    expect(await store.get('a')).toBeNull();
  });

  it('keeps separate drafts for separate nodes', async () => {
    const store = createMemoryDraftStore();
    await store.put(draft('a', 10));
    await store.put(draft('b', 20));
    expect((await store.get('a'))?.baseUpdatedAt).toBe(10);
    expect((await store.get('b'))?.baseUpdatedAt).toBe(20);
  });
});

describe('isDraftNewer', () => {
  it('restores a draft based on the current server version', () => {
    expect(isDraftNewer(draft('a', 10), 10)).toBe(true);
  });

  it('restores a draft based on a newer-than-server version', () => {
    expect(isDraftNewer(draft('a', 11), 10)).toBe(true);
  });

  it('discards a draft the server has moved past', () => {
    expect(isDraftNewer(draft('a', 9), 10)).toBe(false);
  });
});
