import { useCallback, useEffect, useRef, useState } from 'react';
import type { TiptapDoc } from '../../../shared/types';
import { ApiError } from '../api/client';

export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict';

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
 * A 409 from `save` stops retrying and reports `conflict`; any other failure is
 * retried with exponential backoff before reporting `error`.
 */
export function useAutosave(
  save: (doc: TiptapDoc) => Promise<void>,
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
  const inflightRef = useRef<Promise<void> | null>(null);
  /**
   * Bumped whenever a newer document supersedes an in-flight save, so a stale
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
    const promise = (async () => {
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

    inflightRef.current = promise;
    void promise.finally(() => {
      if (inflightRef.current === promise) inflightRef.current = null;
    });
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
    // Do not start a second PUT with the same base version while one is in
    // flight; the loser would report a spurious conflict.
    if (inflightRef.current !== null) {
      await inflightRef.current;
    }
    if (!pendingRef.current) return;
    // A change may have been scheduled while we awaited the in-flight save.
    clearTimer();
    versionRef.current += 1;
    await run(0, versionRef.current);
  }, [clearTimer, run]);

  const reset = useCallback(() => {
    clearTimer();
    pendingRef.current = false;
    versionRef.current += 1;
    setStatus('idle');
  }, [clearTimer]);

  return { status, schedule, flush, reset };
}
