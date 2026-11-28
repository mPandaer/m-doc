import type { Editor } from '@tiptap/core';
import type { TiptapDoc, TiptapNode } from '../../../shared/types';

/** Result of uploading one asset; `url` is what the image node references. */
export interface UploadedAsset {
  id: string;
  url: string;
}

/** Board and asset ids referenced by a document (or a pasted fragment). */
export interface CollectedReferences {
  boardIds: string[];
  assetIds: string[];
}

/**
 * How copied references map onto their copies. Ids absent from the maps keep
 * pointing at the original resource (for example when the server considered
 * them same-document and returned the same id).
 */
export interface CopiedReferences {
  boards: Record<string, string>;
  assets: Record<string, string>;
}

const ASSET_URL_PREFIX = '/api/assets/';
const BOARD_ID_ATTR_RE = /data-board-id\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const ASSET_URL_RE = /\/api\/assets\/([^"'<>\s?#]+)/g;

function assetIdFromSrc(src: unknown): string | null {
  if (typeof src !== 'string' || !src.startsWith(ASSET_URL_PREFIX)) return null;
  const id = src.slice(ASSET_URL_PREFIX.length).split(/[?#]/)[0] ?? '';
  return id || null;
}

function walkNode(node: TiptapNode, visit: (node: TiptapNode) => void): void {
  visit(node);
  for (const child of node.content ?? []) walkNode(child, visit);
}

/**
 * Collect the board and asset ids a document references, one entry per id.
 *
 * Whiteboard nodes carry `attrs.boardId`; images whose `attrs.src` points at an
 * uploaded asset carry the trailing id. Everything else is ignored.
 */
export function collectReferenceIds(doc: TiptapDoc): CollectedReferences {
  const boardIds: string[] = [];
  const assetIds: string[] = [];
  const seenBoards = new Set<string>();
  const seenAssets = new Set<string>();

  walkNode(doc, (node) => {
    if (node.type === 'whiteboard') {
      const boardId = node.attrs?.boardId;
      if (typeof boardId === 'string' && boardId && !seenBoards.has(boardId)) {
        seenBoards.add(boardId);
        boardIds.push(boardId);
      }
    } else if (node.type === 'image') {
      const assetId = assetIdFromSrc(node.attrs?.src);
      if (assetId && !seenAssets.has(assetId)) {
        seenAssets.add(assetId);
        assetIds.push(assetId);
      }
    }
  });

  return { boardIds, assetIds };
}

/**
 * Return a deep copy of `doc` with referenced board and asset ids replaced by
 * their copies. The input is never mutated.
 */
export function applyCopiedReferences(doc: TiptapDoc, mapping: CopiedReferences): TiptapDoc {
  const clone = JSON.parse(JSON.stringify(doc)) as TiptapDoc;

  walkNode(clone, (node) => {
    if (!node.attrs) return;
    if (node.type === 'whiteboard') {
      const boardId = node.attrs.boardId;
      const copied =
        typeof boardId === 'string' ? mapping.boards[boardId] : undefined;
      if (copied) node.attrs.boardId = copied;
    } else if (node.type === 'image') {
      const assetId = assetIdFromSrc(node.attrs.src);
      const copied = assetId ? mapping.assets[assetId] : undefined;
      if (copied) node.attrs.src = `${ASSET_URL_PREFIX}${copied}`;
    }
  });

  return clone;
}

/**
 * Fallback for pastes where the ProseMirror slice carries no reference nodes:
 * find references in the pasted HTML instead.
 */
export function collectHtmlReferenceIds(html: string): CollectedReferences {
  const boardIds: string[] = [];
  const assetIds: string[] = [];
  const seenBoards = new Set<string>();
  const seenAssets = new Set<string>();

  for (const match of html.matchAll(BOARD_ID_ATTR_RE)) {
    const boardId = match[1] ?? match[2] ?? '';
    if (boardId && !seenBoards.has(boardId)) {
      seenBoards.add(boardId);
      boardIds.push(boardId);
    }
  }
  for (const match of html.matchAll(ASSET_URL_RE)) {
    const assetId = match[1] ?? '';
    if (assetId && !seenAssets.has(assetId)) {
      seenAssets.add(assetId);
      assetIds.push(assetId);
    }
  }

  return { boardIds, assetIds };
}

const BOARD_ID_ATTR_STRIP_RE = /\s*data-board-id\s*=\s*(?:"[^"]*"|'[^']*')/gi;

/**
 * Return a deep copy of `doc` with every cross-document reference neutralised.
 *
 * Used when a copy request fails: writing the original board/asset ids would
 * point the pasted content at another document's resource. A whiteboard keeps
 * its node but loses its `boardId` (the card renders 白板已删除); an uploaded
 * image loses its `src` (it renders as an empty image instead of the source
 * asset). Non-asset images (external URLs, data URLs) are left untouched.
 */
export function neutralizeReferences(doc: TiptapDoc): TiptapDoc {
  const clone = JSON.parse(JSON.stringify(doc)) as TiptapDoc;

  walkNode(clone, (node) => {
    if (node.type === 'whiteboard') {
      node.attrs = { ...(node.attrs ?? {}), boardId: null };
    } else if (node.type === 'image' && assetIdFromSrc(node.attrs?.src)) {
      node.attrs = { ...(node.attrs ?? {}), src: '' };
    }
  });

  return clone;
}

/**
 * HTML counterpart of {@link neutralizeReferences}: strip `data-board-id`
 * attributes and `/api/assets/` URLs from a pasted HTML fragment so the browser
 * can parse a placeholder whiteboard / image node instead of a live reference.
 */
export function neutralizeHtmlReferences(html: string): string {
  return html.replace(BOARD_ID_ATTR_STRIP_RE, '').replace(ASSET_URL_RE, '');
}

/** Rewrite board and asset references in pasted HTML using `mapping`. */
export function rewriteHtmlReferences(html: string, mapping: CopiedReferences): string {
  const withBoards = html.replace(
    BOARD_ID_ATTR_RE,
    (match, doubleQuoted: string | undefined, singleQuoted: string | undefined) => {
      const boardId = doubleQuoted ?? singleQuoted ?? '';
      const copied = mapping.boards[boardId];
      if (!copied) return match;
      const quote = doubleQuoted !== undefined ? '"' : "'";
      return `data-board-id=${quote}${copied}${quote}`;
    },
  );

  return withBoards.replace(ASSET_URL_RE, (match, assetId: string) => {
    const copied = mapping.assets[assetId];
    return copied ? `${ASSET_URL_PREFIX}${copied}` : match;
  });
}

/**
 * Upload pasted image files one at a time and insert each as an image node.
 *
 * A rejected upload (for example an SVG or an oversized file) is skipped so the
 * remaining images still land; the server remains the authority on what is
 * allowed.
 */
export async function insertPastedImages(
  editor: Editor,
  files: File[],
  upload: (file: File) => Promise<UploadedAsset>,
): Promise<void> {
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    try {
      const { url } = await upload(file);
      editor.chain().focus().setImage({ src: url, alt: file.name }).run();
    } catch {
      // Skip this file and continue with the rest.
    }
  }
}
