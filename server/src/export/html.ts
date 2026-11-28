import type { TiptapDoc, TiptapNode } from '../../../shared/types';
import type { ExportContext } from './markdown';

const ASSET_SRC_PREFIX = '/api/assets/';
const MAX_HEADING_LEVEL = 6;

const STYLE = `
body {
  max-width: 736px;
  margin: 0 auto;
  padding: 32px 24px;
  font-size: 16px;
  line-height: 1.74;
  color: #1f2328;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  overflow-wrap: break-word;
}
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.4em 0 0.6em; }
h1 { font-size: 2em; }
h2 { font-size: 1.5em; }
h3 { font-size: 1.25em; }
p { margin: 0.8em 0; }
ul, ol { padding-left: 1.6em; margin: 0.8em 0; }
li { margin: 0.25em 0; }
blockquote {
  margin: 0.8em 0;
  padding: 0.2em 1em;
  color: #59636e;
  border-left: 4px solid #d1d9e0;
}
pre {
  margin: 1em 0;
  padding: 12px 16px;
  overflow: auto;
  background: #f6f8fa;
  border-radius: 6px;
}
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.9em;
}
:not(pre) > code { background: #eff1f3; padding: 0.15em 0.35em; border-radius: 4px; }
table { border-collapse: collapse; margin: 1em 0; }
th, td { border: 1px solid #d1d9e0; padding: 6px 12px; }
th { background: #f6f8fa; }
img { max-width: 100%; height: auto; }
hr { border: 0; border-top: 1px solid #d1d9e0; margin: 1.5em 0; }
.task-list { list-style: none; padding-left: 0.4em; }
.task-item { display: flex; align-items: flex-start; gap: 0.5em; }
.task-item input { margin-top: 0.45em; }
`;

function stringAttr(node: TiptapNode, name: string): string {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : '';
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineNode(node: TiptapNode, ctx: ExportContext): string {
  if (node.type === 'hardBreak') return '<br>';

  if (node.type !== 'text') {
    return renderInline(node.content ?? [], ctx);
  }

  let result = escapeHtml(node.text ?? '');
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case 'bold':
        result = `<strong>${result}</strong>`;
        break;
      case 'italic':
        result = `<em>${result}</em>`;
        break;
      case 'strike':
        result = `<s>${result}</s>`;
        break;
      case 'underline':
        result = `<u>${result}</u>`;
        break;
      case 'code':
        result = `<code>${result}</code>`;
        break;
      case 'link': {
        const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : '';
        result = `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${result}</a>`;
        break;
      }
      default:
        break;
    }
  }
  return result;
}

function renderInline(nodes: TiptapNode[] = [], ctx: ExportContext): string {
  return nodes.map((node) => renderInlineNode(node, ctx)).join('');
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
  return `<img src="${escapeHtml(resolveImageSrc(node, ctx))}" alt="${escapeHtml(
    stringAttr(node, 'alt')
  )}">`;
}

function renderWhiteboard(node: TiptapNode, ctx: ExportContext): string {
  const boardId = stringAttr(node, 'boardId');
  if (!boardId) return '';
  return `<img src="${escapeHtml(ctx.boardImagePath(boardId))}" alt="${escapeHtml(
    ctx.boardName(boardId)
  )}">`;
}

function renderListItem(
  item: TiptapNode,
  ctx: ExportContext,
  task: boolean
): string {
  const children = item.content ?? [];
  const body = children
    .map((child) => renderBlock(child, ctx))
    .filter((part) => part !== '')
    .join('\n');
  if (!task) return `<li>${body}</li>`;
  const checked = item.attrs?.checked === true ? ' checked' : '';
  return `<li class="task-item"><input type="checkbox" disabled${checked}> <span>${body}</span></li>`;
}

function renderList(
  node: TiptapNode,
  ctx: ExportContext,
  ordered: boolean,
  task = false
): string {
  const tag = ordered ? 'ol' : 'ul';
  const className = task ? ' class="task-list"' : '';
  const items = (node.content ?? [])
    .map((item) => renderListItem(item, ctx, task))
    .join('');
  return `<${tag}${className}>${items}</${tag}>`;
}

function renderTableCell(cell: TiptapNode, ctx: ExportContext, header: boolean): string {
  const tag = header ? 'th' : 'td';
  const body = (cell.content ?? [])
    .map((block) => renderBlock(block, ctx))
    .join('');
  return `<${tag}>${body}</${tag}>`;
}

function renderTable(node: TiptapNode, ctx: ExportContext): string {
  const rows = (node.content ?? [])
    .map((row) => {
      const cells = (row.content ?? [])
        .map((cell) => renderTableCell(cell, ctx, cell.type === 'tableHeader'))
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');
  return `<table><tbody>${rows}</tbody></table>`;
}

function renderBlock(node: TiptapNode, ctx: ExportContext): string {
  switch (node.type) {
    case 'heading': {
      const level = Math.min(
        Math.max(Number(node.attrs?.level ?? 1) || 1, 1),
        MAX_HEADING_LEVEL
      );
      return `<h${level}>${renderInline(node.content, ctx)}</h${level}>`;
    }
    case 'paragraph':
      return `<p>${renderInline(node.content, ctx)}</p>`;
    case 'bulletList':
      return renderList(node, ctx, false);
    case 'orderedList':
      return renderList(node, ctx, true);
    case 'taskList':
      return renderList(node, ctx, false, true);
    case 'blockquote':
      return `<blockquote>${renderBlocks(node.content ?? [], ctx)}</blockquote>`;
    case 'codeBlock': {
      const language = stringAttr(node, 'language');
      const className = language
        ? ` class="language-${escapeHtml(language)}"`
        : '';
      return `<pre><code${className}>${escapeHtml(plainText(node.content))}</code></pre>`;
    }
    case 'horizontalRule':
      return '<hr>';
    case 'table':
      return renderTable(node, ctx);
    case 'image':
      return renderImage(node, ctx);
    case 'whiteboard':
      return renderWhiteboard(node, ctx);
    default:
      return renderBlocks(node.content ?? [], ctx);
  }
}

function renderBlocks(nodes: TiptapNode[], ctx: ExportContext): string {
  return nodes
    .map((node) => renderBlock(node, ctx))
    .filter((block) => block !== '')
    .join('\n');
}

export function toHtml(doc: TiptapDoc, ctx: ExportContext): string {
  const body = renderBlocks(doc.content ?? [], ctx);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(ctx.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${escapeHtml(ctx.title)}</h1>
${body}
</body>
</html>
`;
}
