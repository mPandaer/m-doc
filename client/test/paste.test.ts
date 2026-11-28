// @vitest-environment jsdom
import { it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { insertPastedImages } from '../src/editor/paste';

function makeEditor() {
  return new Editor({ extensions: editorExtensions, content: { type: 'doc', content: [] } });
}

it('drops script tags from pasted HTML', () => {
  const editor = makeEditor();
  editor.commands.insertContent('<p>safe</p><script>alert(1)</script>');
  expect(editor.getText()).toContain('safe');
  expect(editor.getText()).not.toContain('alert');
});

it('uploads pasted images and inserts them', async () => {
  const editor = makeEditor();
  const file = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
  await insertPastedImages(editor, [file], async () => ({ id: 'a1', url: '/api/assets/a1' }));
  expect(JSON.stringify(editor.getJSON())).toContain('/api/assets/a1');
});
