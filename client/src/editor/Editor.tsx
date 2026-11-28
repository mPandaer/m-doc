import { useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { TiptapDoc } from '../../../shared/types';
import { editorExtensions } from './extensions';

interface EditorProps {
  content: TiptapDoc;
  onChange: (doc: TiptapDoc) => void;
  /** Called for Ctrl/Cmd+S so the page can flush pending autosave work. */
  onSave?: () => void;
}

/** Rich text document body. The title lives in `nodes.title`, not in this JSON. */
export function Editor({ content, onChange, onSave }: EditorProps) {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const editor = useEditor({
    extensions: editorExtensions,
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
    },
  });

  return (
    <div className="doc-editor">
      <EditorContent editor={editor} />
    </div>
  );
}
