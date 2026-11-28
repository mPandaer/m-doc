import '@testing-library/jest-dom/vitest';

// ProseMirror and Tiptap touch these DOM APIs, which jsdom does not implement.
// Only install the polyfills in a browser-like environment so server tests that
// run in plain Node are unaffected.
if (typeof window !== 'undefined') {
  Range.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  Range.prototype.getClientRects = () =>
    ({
      length: 0,
      item: () => null,
      [Symbol.iterator]: function* iterator() {},
    }) as unknown as DOMRectList;

  document.elementFromPoint = () => null;
}
