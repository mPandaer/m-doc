// @vitest-environment jsdom
import { it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { slashItems } from '../src/editor/extensions/slash';

it('lists the slash commands', () => {
  expect(slashItems.map((item) => item.title)).toEqual([
    '白板', '图片', '表格', '代码块', '引用', '分割线', '待办列表',
  ]);
});

it('inserts a table from the slash command', () => {
  const editor = new Editor({ extensions: editorExtensions, content: { type: 'doc', content: [] } });
  slashItems.find((item) => item.title === '表格')!.run(editor);
  expect(editor.getJSON().content?.[0]?.type).toBe('table');
});
