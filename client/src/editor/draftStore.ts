import type { TiptapDoc } from '../../../shared/types';

/**
 * One unsaved document snapshot.
 *
 * `baseUpdatedAt` is the server version the editor content was based on when
 * the draft was written. Comparing it against the server's `updatedAt` on the
 * next load tells us whether the draft still sits on top of the current content
 * (restore it) or behind a newer write from another tab (discard it).
 */
export interface DraftRecord {
  nodeId: string;
  content: TiptapDoc;
  baseUpdatedAt: number;
  savedAt: number;
}

/** Persistence for unsaved editor snapshots. */
export interface DraftStore {
  put(record: DraftRecord): Promise<void>;
  get(nodeId: string): Promise<DraftRecord | null>;
  clear(nodeId: string): Promise<void>;
}

/**
 * A draft is worth restoring when it was written against the server's current
 * version (or a newer one, which should not happen). If the server has moved
 * ahead — another tab saved first — the local snapshot is stale and ignored.
 */
export function isDraftNewer(draft: DraftRecord, serverUpdatedAt: number): boolean {
  return draft.baseUpdatedAt >= serverUpdatedAt;
}

/** A process-lifetime store used when IndexedDB is unavailable (tests, SSR). */
export function createMemoryDraftStore(): DraftStore {
  const records = new Map<string, DraftRecord>();
  return {
    async put(record) {
      records.set(record.nodeId, record);
    },
    async get(nodeId) {
      return records.get(nodeId) ?? null;
    },
    async clear(nodeId) {
      records.delete(nodeId);
    },
  };
}

const DB_NAME = 'm-doc';
const STORE_NAME = 'drafts';
const DB_VERSION = 1;

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'nodeId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function createIndexedDbDraftStore(db: IDBDatabase): DraftStore {
  const store = () => db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME);
  return {
    async put(record) {
      await requestToPromise(store().put(record));
    },
    async get(nodeId) {
      const record = await requestToPromise<DraftRecord | undefined>(store().get(nodeId));
      return record ?? null;
    },
    async clear(nodeId) {
      await requestToPromise(store().delete(nodeId));
    },
  };
}

/** Prefer IndexedDB; fall back to memory when the runtime has no support. */
export async function openDraftStore(): Promise<DraftStore> {
  if (typeof indexedDB === 'undefined') return createMemoryDraftStore();
  try {
    const db = await openIndexedDb();
    return createIndexedDbDraftStore(db);
  } catch {
    return createMemoryDraftStore();
  }
}

/**
 * Shared store for the app. Opened once per module load; the promise is reused
 * by every Document page so concurrent mounts do not open the database twice.
 */
export const draftStore: Promise<DraftStore> = openDraftStore();
