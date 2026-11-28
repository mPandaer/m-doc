import { EditorContent, useEditor } from '@tiptap/react';
import type { TiptapDoc } from '../../../shared/types';
import { editorExtensions } from './extensions';

interface EditorProps {
  content: TiptapDoc;
  onChange: (doc: TiptapDoc) => void;
}

/** Rich text document body. The title lives in `nodes.title`, not in this JSON. */
export function Editor({ content, onChange }: EditorProps) {
  const editor = useEditor({
    extensions: editorExtensions,
    content,
    onUpdate: ({ editor }) => onChange(editor.getJSON() as TiptapDoc),
  });

  return (
    <div className="doc-editor">
      <EditorContent editor={editor} />
    </div>
  );
}
