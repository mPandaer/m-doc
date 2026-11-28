import { describe, it, expect } from 'vitest';
import { extractHeadings } from '../src/editor/outline';

describe('extractHeadings', () => {
  it('extracts H1–H3 headings in document order', () => {
    const doc = { type: 'doc', content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '背景' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '正文' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '方案' }] },
      { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: '忽略' }] },
    ] } as any;
    expect(extractHeadings(doc)).toEqual([
      { level: 1, text: '背景', index: 0 },
      { level: 2, text: '方案', index: 1 },
    ]);
  });
});
