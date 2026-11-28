import type { TiptapDoc, TiptapNode } from '../../../shared/types';

export interface OutlineHeading {
  level: number;
  text: string;
  /** Sequential index among the kept headings; matches the outline item order. */
  index: number;
}

/** Flatten every text descendant so headings containing marks still read cleanly. */
function flattenText(node: TiptapNode): string {
  if (typeof node.text === 'string') return node.text;
  if (!node.content) return '';
  return node.content.map(flattenText).join('');
}

/**
 * Extract level 1–3 headings from the document's top-level nodes.
 *
 * Only top-level headings are listed, mirroring the outline's index mapping to
 * `querySelectorAll('h1,h2,h3')` on the editor DOM.
 */
export function extractHeadings(doc: TiptapDoc): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  for (const node of doc.content ?? []) {
    if (node.type !== 'heading') continue;
    const level = node.attrs?.level;
    if (typeof level !== 'number' || level < 1 || level > 3) continue;
    headings.push({ level, text: flattenText(node), index: headings.length });
  }
  return headings;
}
