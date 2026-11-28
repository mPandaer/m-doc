import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Underline from '@tiptap/extension-underline';
import StarterKit from '@tiptap/starter-kit';

/**
 * Extensions shared by the editor and later tasks (slash menu, image paste).
 *
 * StarterKit bundles Link and Underline in Tiptap 3; disable those copies so the
 * configured versions below are the only ones registered. Undo/redo (history)
 * stays enabled through StarterKit.
 */
export const editorExtensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    link: false,
    underline: false,
  }),
  Link.configure({ openOnClick: false }),
  Image,
  TableKit,
  TaskList,
  TaskItem.configure({ nested: true }),
  Underline,
  Placeholder.configure({ placeholder: '请输入内容，输入 / 插入…' }),
];
