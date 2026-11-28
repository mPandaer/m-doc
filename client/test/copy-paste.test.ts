import { it, expect } from 'vitest';
import {
  applyCopiedReferences,
  collectHtmlReferenceIds,
  collectReferenceIds,
  neutralizeHtmlReferences,
  neutralizeReferences,
  rewriteHtmlReferences,
} from '../src/editor/paste';

const doc = {
  type: 'doc',
  content: [
    { type: 'whiteboard', attrs: { boardId: 'b1', collapsed: false } },
    { type: 'image', attrs: { src: '/api/assets/a1' } },
    { type: 'paragraph', content: [{ type: 'text', text: 'text' }] },
  ],
} as const;

it('collects board and asset ids', () => {
  expect(collectReferenceIds(doc as any)).toEqual({ boardIds: ['b1'], assetIds: ['a1'] });
});

it('collects ids from nested content, once per id', () => {
  const nested = {
    type: 'doc',
    content: [
      {
        type: 'blockquote',
        content: [
          { type: 'whiteboard', attrs: { boardId: 'b1' } },
          { type: 'image', attrs: { src: '/api/assets/a1' } },
        ],
      },
      { type: 'whiteboard', attrs: { boardId: 'b1' } },
      // External images and non-image nodes are not references.
      { type: 'image', attrs: { src: 'https://example.com/a.png' } },
      { type: 'image', attrs: { src: 'data:image/png;base64,AAAA' } },
    ],
  } as any;
  expect(collectReferenceIds(nested)).toEqual({ boardIds: ['b1'], assetIds: ['a1'] });
});

it('applies copied ids without mutating the input', () => {
  const out = applyCopiedReferences(doc as any, { boards: { b1: 'b2' }, assets: { a1: 'a2' } });
  expect(JSON.stringify(out)).toContain('"boardId":"b2"');
  expect(JSON.stringify(out)).toContain('/api/assets/a2');
  expect(JSON.stringify(doc)).toContain('"boardId":"b1"');
  expect(JSON.stringify(doc)).toContain('/api/assets/a1');
});

it('leaves unmatched references and unrelated content untouched', () => {
  const out = applyCopiedReferences(doc as any, { boards: {}, assets: {} });
  expect(out).toEqual(doc);
  expect(out).not.toBe(doc);
});

it('finds references in pasted HTML', () => {
  const html =
    '<div data-whiteboard data-board-id="b1"></div><img src="/api/assets/a1"><img src="https://example.com/x.png">';
  expect(collectHtmlReferenceIds(html)).toEqual({ boardIds: ['b1'], assetIds: ['a1'] });
});

it('rewrites references in pasted HTML', () => {
  const html =
    "<div data-whiteboard data-board-id='b1'></div><img src=\"/api/assets/a1\"><p>/api/assets/keep</p>";
  const out = rewriteHtmlReferences(html, { boards: { b1: 'b2' }, assets: { a1: 'a2' } });
  expect(out).toContain('data-board-id=\'b2\'');
  expect(out).toContain('/api/assets/a2');
  expect(out).toContain('/api/assets/keep');
});

it('neutralises failed cross-document references into placeholders', () => {
  const out = neutralizeReferences(doc as any);
  expect(JSON.stringify(out)).not.toContain('"boardId":"b1"');
  expect(JSON.stringify(out)).toContain('"boardId":null');
  expect(JSON.stringify(out)).not.toContain('/api/assets/a1');
  expect(JSON.stringify(out)).toContain('"src":""');
  // The input is never mutated.
  expect(JSON.stringify(doc)).toContain('"boardId":"b1"');
  expect(JSON.stringify(doc)).toContain('/api/assets/a1');
});

it('leaves external images untouched when neutralising', () => {
  const withExternal = {
    type: 'doc',
    content: [{ type: 'image', attrs: { src: 'https://example.com/a.png' } }],
  } as any;
  expect(neutralizeReferences(withExternal)).toEqual(withExternal);
});

it('neutralises references in pasted HTML', () => {
  const html =
    '<div data-whiteboard data-board-id="b1"></div><img src="/api/assets/a1"><img src="https://example.com/x.png">';
  const out = neutralizeHtmlReferences(html);
  expect(out).not.toContain('data-board-id="b1"');
  expect(out).not.toContain('/api/assets/a1');
  expect(out).toContain('data-whiteboard');
  expect(out).toContain('https://example.com/x.png');
});
