import { Extension, type Editor } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion';
import { SlashMenu, type SlashMenuHandle, type SlashMenuProps } from '../SlashMenu';
import { insertPastedImages, type UploadedAsset } from '../paste';

export interface SlashItem {
  title: string;
  run: (editor: Editor) => void;
}

export interface SlashExtensionOptions {
  /** Creates a board for the document and inserts the whiteboard node. */
  onInsertWhiteboard: (editor: Editor) => void;
}

type AssetUploader = (file: File) => Promise<UploadedAsset>;

/**
 * The editor owns the document id and the asset API, so it registers an
 * uploader here; the image slash command reads it from the editor instance.
 */
const assetUploaders = new WeakMap<Editor, AssetUploader>();

export function setAssetUploader(editor: Editor, upload: AssetUploader): void {
  assetUploaders.set(editor, upload);
}

/** Open a hidden file picker and resolve with the chosen image files. */
function pickImageFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.style.display = 'none';
    input.addEventListener(
      'change',
      () => {
        const files = Array.from(input.files ?? []).filter((file) =>
          file.type.startsWith('image/'),
        );
        input.remove();
        resolve(files);
      },
      { once: true },
    );
    document.body.appendChild(input);
    input.click();
  });
}

async function runImageCommand(editor: Editor): Promise<void> {
  const upload = assetUploaders.get(editor);
  if (!upload) return;
  const files = await pickImageFiles();
  if (files.length === 0) return;
  await insertPastedImages(editor, files, upload);
}

export const slashItems: SlashItem[] = [
  // The whiteboard handler is injected per editor by createSlashExtension.
  { title: '白板', run: () => {} },
  {
    title: '图片',
    run: (editor) => {
      void runImageCommand(editor);
    },
  },
  {
    title: '表格',
    run: (editor) => {
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    },
  },
  {
    title: '代码块',
    run: (editor) => {
      editor.chain().focus().toggleCodeBlock().run();
    },
  },
  {
    title: '引用',
    run: (editor) => {
      editor.chain().focus().toggleBlockquote().run();
    },
  },
  {
    title: '分割线',
    run: (editor) => {
      editor.chain().focus().setHorizontalRule().run();
    },
  },
  {
    title: '待办列表',
    run: (editor) => {
      editor.chain().focus().toggleTaskList().run();
    },
  },
];

function withWhiteboardHandler({ onInsertWhiteboard }: SlashExtensionOptions): SlashItem[] {
  return slashItems.map((item) =>
    item.title === '白板' ? { ...item, run: (editor) => onInsertWhiteboard(editor) } : item,
  );
}

export function createSlashExtension(options: SlashExtensionOptions): Extension {
  const items = withWhiteboardHandler(options);

  return Extension.create({
    name: 'slashMenu',
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem, SlashItem>({
          editor: this.editor,
          char: '/',
          items: ({ query }) => {
            const needle = query.trim().toLowerCase();
            if (!needle) return items;
            return items.filter((item) => item.title.toLowerCase().includes(needle));
          },
          command: ({ editor, range, props }) => {
            editor.chain().focus().deleteRange(range).run();
            props.run(editor);
          },
          render: () => {
            let component: ReactRenderer<SlashMenuHandle, SlashMenuProps> | null = null;
            let unmount: (() => void) | null = null;

            return {
              onStart: (props: SuggestionProps<SlashItem, SlashItem>) => {
                component = new ReactRenderer<SlashMenuHandle, SlashMenuProps>(SlashMenu, {
                  editor: props.editor,
                  props: { items: props.items, command: props.command },
                });
                unmount = props.mount(component.element);
              },
              onUpdate: (props: SuggestionProps<SlashItem, SlashItem>) => {
                component?.updateProps({ items: props.items, command: props.command });
              },
              onKeyDown: (props) => {
                if (props.event.key === 'Escape') {
                  unmount?.();
                  unmount = null;
                  return true;
                }
                return component?.ref?.onKeyDown(props) ?? false;
              },
              onExit: () => {
                unmount?.();
                unmount = null;
                component?.destroy();
                component = null;
              },
            };
          },
        }),
      ];
    },
  });
}
