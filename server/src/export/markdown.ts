import type { TiptapDoc, TiptapNode } from '../../../shared/types';

export interface ExportContext {
  title: string;
  boardName: (boardId: string) => string;
  assetPath: (assetId: string) => string;
  boardImagePath: (boardId: string) => string;
}

const ASSET_SRC_PREFIX = '/api/assets/';
const MAX_HEADING_LEVEL = 6;

function stringAttr(node: TiptapNode, name: string): string {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : '';
}

function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]])/g, '\\$1');
}

function codeSpan(text: string): string {
  let longestRun = 0;
  for (const match of text.matchAll(/`+/g)) {
    longestRun = Math.max(longestRun, match[0].length);
  }
  const fence = '`'.repeat(longestRun + 1);
  const padding = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${padding}${text}${padding}${fence}`;
}

function applyMarks(text: string, node: TiptapNode): string {
  const marks = node.marks ?? [];
  let result = text;

  // Code spans must wrap the raw text first; wrapping them later would put
  // the delimiter inside the span.
  for (const mark of marks) {
    if (mark.type === 'code') result = codeSpan(result);
  }
  for (const mark of marks) {
    switch (mark.type) {
      case 'bold':
        result = `**${result}**`;
        break;
      case 'italic':
        result = `*${result}*`;
        break;
      case 'strike':
        result = `~~${result}~~`;
        break;
      case 'link': {
        const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : '';
        result = `[${result}](${href})`;
        break;
      }
      default:
        break;
    }
  }
  return result;
}

function renderInlineNode(node: TiptapNode): string {
  switch (node.type) {
    case 'text': {
      const text = node.text ?? '';
      const escaped = (node.marks ?? []).some((mark) => mark.type === 'code')
        ? text
        : escapeMarkdown(text);
      return applyMarks(escaped, node);
    }
    case 'hardBreak':
      return '\n';
    default:
      return renderInline(node.content ?? []);
  }
}

function renderInline(nodes: TiptapNode[] = []): string {
  return nodes.map(renderInlineNode).join('');
}

function plainText(nodes: TiptapNode[] = []): string {
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '\n';
      if (typeof node.text === 'string') return node.text;
      return plainText(node.content ?? []);
    })
    .join('');
}

function resolveImageSrc(node: TiptapNode, ctx: ExportContext): string {
  const src = stringAttr(node, 'src');
  if (!src.startsWith(ASSET_SRC_PREFIX)) return src;
  const assetId = src.slice(ASSET_SRC_PREFIX.length).split(/[?#]/, 1)[0] ?? '';
  return assetId ? ctx.assetPath(assetId) : src;
}

function renderImage(node: TiptapNode, ctx: ExportContext): string {
  const alt = escapeMarkdown(stringAttr(node, 'alt'));
  return `![${alt}](${resolveImageSrc(node, ctx)})`;
}

function renderWhiteboard(node: TiptapNode, ctx: ExportContext): string {
  const boardId = stringAttr(node, 'boardId');
  if (!boardId) return '';
  const name = escapeMarkdown(ctx.boardName(boardId));
  return `![${name}](${ctx.boardImagePath(boardId)})`;
}

function isChecked(value: unknown): boolean {
  return value === true;
}

function listItemHead(node: TiptapNode | undefined, ctx: ExportContext): string {
  if (!node) return '';
  if ((node.type === 'paragraph' || node.type === 'heading') && node.content) {
    return renderInline(node.content);
  }
  return renderBlocks([node], ctx).replace(/\n/g, '\n  ');
}

function renderListItem(
  item: TiptapNode,
  ctx: ExportContext,
  marker: string,
  indent: string,
  task: boolean
): string {
  const children = item.content ?? [];
  const checkbox = task ? (isChecked(item.attrs?.checked) ? '[x] ' : '[ ] ') : '';
  const lines = [`${indent}${marker} ${checkbox}${listItemHead(children[0], ctx)}`.trimEnd()];
  for (const child of children.slice(1)) {
    const rendered = renderBlock(child, ctx, `${indent}  `);
    if (rendered) lines.push(rendered);
  }
  return lines.join('\n');
}

function renderList(
  node: TiptapNode,
  ctx: ExportContext,
  indent: string,
  ordered: boolean,
  task = false
): string {
  return (node.content ?? [])
    .map((item, index) =>
      renderListItem(item, ctx, ordered ? `${index + 1}.` : '-', indent, task)
    )
    .join('\n');
}

function renderBlockquote(node: TiptapNode, ctx: ExportContext, indent: string): string {
  const inner = renderBlocks(node.content ?? [], ctx, indent);
  return inner
    .split('\n')
    .map((line) => (line ? `${indent}> ${line}` : `${indent}>`))
    .join('\n');
}

function renderCodeBlock(node: TiptapNode, indent: string): string {
  const language = stringAttr(node, 'language');
  const code = plainText(node.content);
  return `${indent}\`\`\`${language}\n${code}\n${indent}\`\`\``;
}

function renderTableCell(cell: TiptapNode, ctx: ExportContext): string {
  const blocks = cell.content ?? [];
  const text = blocks
    .map((block) =>
      block.type === 'paragraph' ? renderInline(block.content) : renderBlocks([block], ctx)
    )
    .join(' ');
  return text.replace(/\n/g, ' ').replace(/\|/g, '\\|').trim();
}

function renderTable(node: TiptapNode, ctx: ExportContext, indent: string): string {
  const rows = node.content ?? [];
  return rows
    .map((row, index) => {
      const cells = (row.content ?? []).map((cell) => renderTableCell(cell, ctx));
      const line = `${indent}| ${cells.join(' | ')} |`;
      if (index !== 0) return line;
      return `${line}\n${indent}| ${cells.map(() => '---').join(' | ')} |`;
    })
    .join('\n');
}

function renderBlock(node: TiptapNode, ctx: ExportContext, indent = ''): string {
  switch (node.type) {
    case 'heading': {
      const level = Math.min(
        Math.max(Number(node.attrs?.level ?? 1) || 1, 1),
        MAX_HEADING_LEVEL
      );
      return `${indent}${'#'.repeat(level)} ${renderInline(node.content)}`;
    }
    case 'paragraph':
      return node.content?.length ? `${indent}${renderInline(node.content)}` : '';
    case 'bulletList':
      return renderList(node, ctx, indent, false);
    case 'orderedList':
      return renderList(node, ctx, indent, true);
    case 'taskList':
      return renderList(node, ctx, indent, false, true);
    case 'blockquote':
      return renderBlockquote(node, ctx, indent);
    case 'codeBlock':
      return renderCodeBlock(node, indent);
    case 'horizontalRule':
      return `${indent}---`;
    case 'table':
      return renderTable(node, ctx, indent);
    case 'image':
      return `${indent}${renderImage(node, ctx)}`;
    case 'whiteboard':
      return `${indent}${renderWhiteboard(node, ctx)}`;
    default:
      return renderBlocks(node.content ?? [], ctx, indent);
  }
}

function renderBlocks(nodes: TiptapNode[], ctx: ExportContext, indent = ''): string {
  return nodes
    .map((node) => renderBlock(node, ctx, indent))
    .filter((block) => block !== '')
    .join('\n\n');
}

export function toMarkdown(doc: TiptapDoc, ctx: ExportContext): string {
  const title = `# ${escapeMarkdown(ctx.title)}`;
  const body = renderBlocks(doc.content ?? [], ctx);
  return body ? `${title}\n\n${body}\n` : `${title}\n`;
}
