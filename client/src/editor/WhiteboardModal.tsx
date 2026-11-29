import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement, NonDeleted } from '@excalidraw/excalidraw/element/types';
import { api } from '../api/client';

declare global {
  interface Window {
    /** Directory holding the self-hosted Excalidraw fonts. */
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

if (typeof window !== 'undefined') {
  window.EXCALIDRAW_ASSET_PATH = '/excalidraw-assets/';
}

const SAVE_DELAY_MS = 600;

type ExcalidrawModule = typeof import('@excalidraw/excalidraw');

export interface WhiteboardModalProps {
  boardId: string;
  name: string;
  onClose: () => void;
  onRenamed: (name: string) => void;
}

interface Scene {
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState>;
}

function parseScene(raw: string | undefined): Scene {
  try {
    const parsed = JSON.parse(raw ?? '{}') as {
      elements?: readonly ExcalidrawElement[];
      appState?: Partial<AppState>;
    };
    return {
      elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      appState: parsed.appState ?? {},
    };
  } catch {
    return { elements: [], appState: {} };
  }
}

/** The scene never contains image bytes; those live in `board_files`. */
function serializeScene(scene: Scene): string {
  return JSON.stringify({ type: 'excalidraw', elements: scene.elements, appState: scene.appState });
}

function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataURLToBlob(dataURL: string): Blob {
  const comma = dataURL.indexOf(',');
  if (comma === -1) return new Blob([]);
  const header = dataURL.slice(0, comma);
  const payload = dataURL.slice(comma + 1);
  const mime = /data:([^;]+)/.exec(header)?.[1] ?? 'application/octet-stream';

  if (!/;base64/i.test(header)) {
    return new Blob([decodeURIComponent(payload)], { type: mime });
  }

  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mime });
}

/** Fullscreen Excalidraw editor for one board, loaded lazily on first open. */
export function WhiteboardModal({ boardId, name, onClose, onRenamed }: WhiteboardModalProps) {
  const [module, setModule] = useState<ExcalidrawModule | null>(null);
  const [initialData, setInitialData] = useState<ExcalidrawInitialDataState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** True when the forced save on close failed and the modal must stay open. */
  const [closeFailed, setCloseFailed] = useState(false);
  const [title, setTitle] = useState(name);

  const sceneRef = useRef<Scene | null>(null);
  const filesRef = useRef<BinaryFiles>({});
  const uploadedIdsRef = useRef<Set<string>>(new Set());
  const pendingUploadsRef = useRef<Array<Promise<void>>>([]);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closingRef = useRef(false);
  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null);

  // Load the scene, the image files and the Excalidraw module together.
  useEffect(() => {
    let cancelled = false;

    excalidrawApiRef.current = null;
    (async () => {
      try {
        const [mod, board, metas] = await Promise.all([
          import('@excalidraw/excalidraw'),
          api.getBoard(boardId),
          api.listBoardFiles(boardId),
        ]);
        await import('@excalidraw/excalidraw/index.css');
        if (cancelled) return;

        const files: BinaryFiles = {};
        await Promise.all(
          metas.map(async (meta) => {
            try {
              const blob = await api.getBoardFile(boardId, meta.fileId);
              const dataURL = await blobToDataURL(blob);
              files[meta.fileId] = {
                id: meta.fileId as BinaryFileData['id'],
                mimeType: meta.mime as BinaryFileData['mimeType'],
                dataURL: dataURL as BinaryFileData['dataURL'],
                created: Date.now(),
              };
              uploadedIdsRef.current.add(meta.fileId);
            } catch {
              // A missing file stays absent; Excalidraw shows its own placeholder.
            }
          }),
        );
        if (cancelled) return;

        const scene = parseScene(board.scene);
        sceneRef.current = scene;
        filesRef.current = files;
        setModule(mod);
        setInitialData({
          elements: scene.elements,
          appState: scene.appState,
          files,
          scrollToContent: true,
        } as ExcalidrawInitialDataState);
      } catch {
        if (!cancelled) setLoadError('白板加载失败');
      }
    })();

    return () => {
      cancelled = true;
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [boardId]);

  const uploadFile = useCallback(
    async (fileId: string, dataURL: string): Promise<void> => {
      const blob = dataURLToBlob(dataURL);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await api.uploadBoardFile(boardId, fileId, blob);
          return;
        } catch (error) {
          const status = (error as { status?: number } | undefined)?.status;
          // 4xx means the server will never accept this file (unsupported type
          // or too large): drop it so it cannot block later scene saves.
          if (typeof status === 'number' && status >= 400 && status < 500) {
            delete filesRef.current[fileId];
            uploadedIdsRef.current.delete(fileId);
            setSaveError('白板中有图片格式不受支持或体积过大，已跳过');
            return;
          }
          if (attempt === 1) {
            uploadedIdsRef.current.delete(fileId);
            setSaveError('白板图片上传失败，稍后重试');
            return;
          }
        }
      }
    },
    [boardId],
  );

  /** Queue any image that is not on the server yet (new or previously failed). */
  const queuePendingUploads = useCallback(() => {
    for (const [fileId, file] of Object.entries(filesRef.current)) {
      if (uploadedIdsRef.current.has(fileId)) continue;
      uploadedIdsRef.current.add(fileId);
      const task = uploadFile(fileId, file.dataURL);
      // Keep rejected uploads from surfacing as unhandled before the save.
      task.catch(() => undefined);
      pendingUploadsRef.current.push(task);
    }
  }, [uploadFile]);

  const flushScene = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    queuePendingUploads();
    const uploads = pendingUploadsRef.current;
    pendingUploadsRef.current = [];
    if (uploads.length > 0) {
      // Uploads are best-effort: a rejected image must not block the scene.
      await Promise.allSettled(uploads);
    }

    const scene = sceneRef.current;
    if (!scene) return;
    await api.updateBoard(boardId, { scene: serializeScene(scene) });
  }, [boardId, queuePendingUploads]);

  const saveThumbnail = useCallback(async () => {
    const mod = module;
    const scene = sceneRef.current;
    if (!mod || !scene) return;
    const blob = await mod.exportToBlob({
      elements: scene.elements as readonly NonDeleted<ExcalidrawElement>[],
      appState: { ...scene.appState, exportBackground: true },
      files: filesRef.current,
      mimeType: 'image/png',
    });
    await api.putThumbnail(boardId, blob);
  }, [boardId, module]);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void flushScene()
        .then(() => {
          setSaveError(null);
          setCloseFailed(false);
        })
        .catch(() => setSaveError('白板保存失败，请重试'));
    }, SAVE_DELAY_MS);
  }, [flushScene]);

  const handleChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      sceneRef.current = { elements, appState };
      filesRef.current = files;
      queuePendingUploads();
      scheduleSave();
    },
    [queuePendingUploads, scheduleSave],
  );

  const commitName = useCallback(async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setTitle(name);
      return;
    }
    if (trimmed === name) return;

    try {
      const updated = await api.updateBoard(boardId, { name: trimmed });
      const nextName = updated?.name ?? trimmed;
      setTitle(nextName);
      onRenamed(nextName);
      setSaveError(null);
    } catch {
      setTitle(name);
      setSaveError('白板重命名失败');
    }
  }, [boardId, name, onRenamed, title]);

  const handleClose = useCallback(async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setSaveError(null);
    setCloseFailed(false);

    // A failed forced save must not silently drop the local edits: keep the
    // modal open and let the user retry or explicitly discard them.
    try {
      await flushScene();
    } catch {
      closingRef.current = false;
      setCloseFailed(true);
      setSaveError('白板保存失败，请重试');
      return;
    }
    setSaveError(null);
    setCloseFailed(false);
    try {
      await saveThumbnail();
    } catch {
      // Thumbnail generation is a nicety; keep the card without a new preview.
    }

    onClose();
  }, [flushScene, onClose, saveThumbnail]);

  /** 放弃修改: close without saving, discarding the unsaved local changes. */
  const handleDiscard = useCallback(() => {
    closingRef.current = true;
    onClose();
  }, [onClose]);

  const Excalidraw = module?.Excalidraw;

  return createPortal(
    <div className="whiteboard-overlay" role="dialog" aria-modal="true" aria-label="白板编辑器">
      <div className="whiteboard-modal">
        <header className="whiteboard-modal-topbar">
          <input
            className="whiteboard-modal-name"
            aria-label="白板名称"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => void commitName()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void commitName();
              } else if (event.key === 'Escape') {
                setTitle(name);
              }
            }}
          />
          <button
            type="button"
            className="whiteboard-modal-close"
            aria-label="关闭白板"
            onClick={() => void handleClose()}
          >
            关闭
          </button>
        </header>

        {saveError && (
          <div className="whiteboard-modal-error" role="alert">
            <span className="whiteboard-modal-error-text">{saveError}</span>
            {closeFailed && (
              <span className="whiteboard-modal-error-actions">
                <button
                  type="button"
                  className="whiteboard-modal-error-action"
                  onClick={() => void handleClose()}
                >
                  重试
                </button>
                <button
                  type="button"
                  className="whiteboard-modal-error-action"
                  onClick={handleDiscard}
                >
                  放弃修改
                </button>
              </span>
            )}
          </div>
        )}

        <div className="whiteboard-modal-body" data-testid="board-canvas">
          {loadError ? (
            <div className="whiteboard-modal-status">{loadError}</div>
          ) : Excalidraw && initialData ? (
            <Excalidraw
              initialData={initialData}
              onChange={handleChange}
              excalidrawAPI={(instance) => {
                excalidrawApiRef.current = instance;
              }}
            />
          ) : (
            <div className="whiteboard-modal-status">加载中…</div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
