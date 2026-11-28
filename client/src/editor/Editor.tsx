import { useEffect, useMemo, useRef } from 'react';
import type { Editor as TiptapEditor } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import type { TiptapDoc } from '../../../shared/types';
import { api } from '../api/client';
import { editorExtensions } from './extensions';
import { createSlashExtension, setAssetUploader } from './extensions/slash';
import { insertPastedImages } from './paste';

interface EditorProps {
  content: TiptapDoc;
  onChange: (doc: TiptapDoc) => void;
  /** Called for Ctrl/Cmd+S so the page can flush pending autosave work. */
  onSave?: () => void;
  /** Document id; needed to upload assets pasted into the editor. */
  nodeId?: string;
  /** Slash 白板 command. Wired by the page once the whiteboard node exists. */
  onInsertWhiteboard?: () => void;
}

/** Rich text document body. The title lives in `nodes.title`, not in this JSON. */
export function Editor({ content, onChange, onSave, nodeId, onInsertWhiteboard }: EditorProps) {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const nodeIdRef = useRef(nodeId);
  nodeIdRef.current = nodeId;
  const onInsertWhiteboardRef = useRef(onInsertWhiteboard);
  onInsertWhiteboardRef.current = onInsertWhiteboard;
  const editorRef = useRef<TiptapEditor | null>(null);

  const extensions = useMemo(
    () => [
      ...editorExtensions,
      createSlashExtension({ onInsertWhiteboard: () => onInsertWhiteboardRef.current?.() }),
    ],
    [],
  );

  const editor = useEditor({
    extensions,
    content,
    onUpdate: ({ editor }) => onChange(editor.getJSON() as TiptapDoc),
    editorProps: {
      handleKeyDown: (_view, event) => {
        const mod = event.metaKey || event.ctrlKey;
        if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
          event.preventDefault();
          onSaveRef.current?.();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
          file.type.startsWith('image/'),
        );
        const id = nodeIdRef.current;
        const target = editorRef.current;
        if (!id || !target || files.length === 0) return false;

        event.preventDefault();
        void insertPastedImages(target, files, (file) => api.uploadAsset(id, file));
        return true;
      },
    },
  });

  useEffect(() => {
    editorRef.current = editor;
    if (editor && nodeId) {
      setAssetUploader(editor, (file) => api.uploadAsset(nodeId, file));
    }
  }, [editor, nodeId]);

  return (
    <div className="doc-editor">
      <EditorContent editor={editor} />
    </div>
  );
}
