import { useCallback, useEffect, useRef, useState } from 'react';
import type { TiptapDoc } from '../../../shared/types';
import { ApiError } from '../api/client';

export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict';

export interface SaveOptions {
  /** Use `fetch` keepalive so the request survives a page unload. */
  keepalive?: boolean;
}

export interface AutosaveOptions {
  /** Debounce window in milliseconds. Defaults to 800. */
  delay?: number;
  /** Number of retries after the first failed save. Defaults to 2. */
  retries?: number;
}

export interface AutosaveState {
  status: AutosaveStatus;
  /** Queue a document for saving after the debounce window. */
  schedule(doc: TiptapDoc): void;
  /** Save the latest document immediately, cancelling the debounce. */
  flush(): Promise<void>;
  /**
   * Start a best-effort keepalive save immediately, without waiting behind an
   * in-flight save. For `beforeunload` only.
   */
  flushKeepalive(): void;
  /**
   * Persist the latest unsaved document while the component is unmounting.
   *
   * Unlike `flush`, this ignores the mounted flag: the page is going away but
   * the save closure is still bound to the outgoing document id, so the write
   * targets the right document. The save is chained behind any in-flight save
   * so both PUTs never share a stale `baseUpdatedAt`.
   */
  flushOnUnmount(): void;
  /** Clear any pending save and return to `idle`. */
  reset(): void;
}

const DEFAULT_DELAY = 800;
const DEFAULT_RETRIES = 2;
/** Retry backoff: 1s, 2s, 4s, … */
const RETRY_BASE_MS = 1000;

/**
 * Debounced autosave with retry and conflict handling.
 *
 * Saves are serialized: a save that fires while another is in flight waits for
 * it to settle, so consecutive PUTs never share a stale `baseUpdatedAt`.
 *
 * A 409 from `save` stops retrying and reports `conflict`; any other failure is
 * retried with exponential backoff before reporting `error`.
 */
export function useAutosave(
  save: (doc: TiptapDoc, options?: SaveOptions) => Promise<void>,
  options: AutosaveOptions = {},
): AutosaveState {
  const [status, setStatus] = useState<AutosaveStatus>('idle');

  const saveRef = useRef(save);
  saveRef.current = save;
  const delayRef = useRef(options.delay ?? DEFAULT_DELAY);
  delayRef.current = options.delay ?? DEFAULT_DELAY;
  const retriesRef = useRef(options.retries ?? DEFAULT_RETRIES);
  retriesRef.current = options.retries ?? DEFAULT_RETRIES;

  const docRef = useRef<TiptapDoc | null>(null);
  /** True while the latest scheduled document has not been saved successfully. */
  const pendingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Tail of the save queue; every save chains behind the previous one. */
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  /**
   * Bumped whenever a newer document supersedes a queued save, so a stale
   * result cannot overwrite the status of newer work.
   */
  const versionRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const run = useCallback((attempt: number, version: number): Promise<void> => {
    const previous = queueRef.current;
    const promise = (async () => {
      await previous.catch(() => undefined);
      // Superseded while queued: newer work owns the save.
      if (!mountedRef.current || version !== versionRef.current) return;

      const doc = docRef.current;
      if (doc === null) return;

      if (mountedRef.current) setStatus('saving');
      try {
        await saveRef.current(doc);
        if (!mountedRef.current || version !== versionRef.current) return;
        pendingRef.current = false;
        setStatus('saved');
      } catch (error) {
        if (!mountedRef.current || version !== versionRef.current) return;
        // A stale writer must not be retried: another tab owns the document.
        if (error instanceof ApiError && error.status === 409) {
          setStatus('conflict');
          return;
        }
        if (attempt < retriesRef.current) {
          timerRef.current = setTimeout(() => {
            timerRef.current = null;
            void run(attempt + 1, version);
          }, RETRY_BASE_MS * 2 ** attempt);
          return;
        }
        setStatus('error');
      }
    })();

    queueRef.current = promise.catch(() => undefined);
    return promise;
  }, []);

  const schedule = useCallback(
    (doc: TiptapDoc) => {
      docRef.current = doc;
      pendingRef.current = true;
      versionRef.current += 1;
      clearTimer();
      setStatus('saving');
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void run(0, versionRef.current);
      }, delayRef.current);
    },
    [clearTimer, run],
  );

  const flush = useCallback(async (): Promise<void> => {
    clearTimer();
    if (!pendingRef.current) return;
    versionRef.current += 1;
    await run(0, versionRef.current);
  }, [clearTimer, run]);

  const flushKeepalive = useCallback(() => {
    const doc = docRef.current;
    if (doc === null || !pendingRef.current) return;
    clearTimer();
    // Deliberately bypass the queue: the page may disappear before an
    // in-flight save settles. A duplicate write is acceptable.
    void saveRef.current(doc, { keepalive: true }).catch(() => undefined);
  }, [clearTimer]);

  const flushOnUnmount = useCallback(() => {
    if (!pendingRef.current) return;
    const doc = docRef.current;
    if (doc === null) return;
    pendingRef.current = false;
    clearTimer();
    // Chain behind the in-flight save (if any) so the retry uses the advanced
    // `baseUpdatedAt`; do not consult `mountedRef`, which is already false.
    void queueRef.current
      .catch(() => undefined)
      .then(() => saveRef.current(doc))
      .catch(() => undefined);
  }, [clearTimer]);

  const reset = useCallback(() => {
    clearTimer();
    pendingRef.current = false;
    versionRef.current += 1;
    setStatus('idle');
  }, [clearTimer]);

  return { status, schedule, flush, flushKeepalive, flushOnUnmount, reset };
}
