import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import AdmZip from 'adm-zip';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { toMarkdown } from '../src/export/markdown';
import { toHtml } from '../src/export/html';
import { testConfig } from './helpers';

const doc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '背景' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: '普通', marks: [{ type: 'bold' }] },
        { type: 'text', text: '文本' },
      ],
    },
    { type: 'image', attrs: { src: '/api/assets/a1', alt: '图' } },
    { type: 'whiteboard', attrs: { boardId: 'b1', collapsed: false } },
  ],
};

const context = {
  title: '会议纪要/第1版',
  boardName: () => '方案草图',
  assetPath: (id: string) => `assets/${id}.png`,
  boardImagePath: (id: string) => `boards/${id}.png`,
};

function makeApp() {
  const config = testConfig();
  const db = openDb(config.dataDir);
  const app = buildApp({ config, db, storage: new LocalStorage(config.dataDir) });
  db.prepare(
    "insert into nodes values ('doc1',null,'doc','会议纪要/第1版',0,1,1)"
  ).run();
  db.prepare(
    "insert into nodes values ('folder1',null,'folder','资料',0,1,1)"
  ).run();
  db.prepare("insert into doc_contents values ('doc1',?,1,1)").run(JSON.stringify(doc));
  db.prepare("insert into boards values ('b1','doc1','方案草图','{}',1,1)").run();
  db.prepare(
    "insert into assets values ('a1','doc1','a.png','image/png',1,'uploads/a1.png',1)"
  ).run();
  return { app, db };
}

async function login(app: FastifyInstance): Promise<{ m_doc_session: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { password: 'test-password' },
  });
  expect(res.statusCode).toBe(200);
  return { m_doc_session: res.cookies[0]!.value };
}

describe('export', () => {
  it('renders Tiptap JSON to Markdown', () => {
    const md = toMarkdown(doc as any, context);
    expect(md).toContain('# 背景');
    expect(md).toContain('**普通**文本');
    expect(md).toContain('![图](assets/a1.png)');
    expect(md).toContain('![方案草图](boards/b1.png)');
  });

  it('renders the supported Markdown block and inline syntax', () => {
    const md = toMarkdown(
      {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '小节' }] },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: '粗', marks: [{ type: 'bold' }] },
              { type: 'text', text: '斜', marks: [{ type: 'italic' }] },
              { type: 'text', text: '删', marks: [{ type: 'strike' }] },
              { type: 'text', text: '码', marks: [{ type: 'code' }] },
              {
                type: 'text',
                text: '链接',
                marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
              },
            ],
          },
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [
                  { type: 'paragraph', content: [{ type: 'text', text: '项目一' }] },
                  {
                    type: 'bulletList',
                    content: [
                      {
                        type: 'listItem',
                        content: [
                          { type: 'paragraph', content: [{ type: 'text', text: '子项' }] },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: 'orderedList',
            content: [
              {
                type: 'listItem',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '第一' }] }],
              },
            ],
          },
          {
            type: 'taskList',
            content: [
              {
                type: 'taskItem',
                attrs: { checked: false },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '待办' }] }],
              },
              {
                type: 'taskItem',
                attrs: { checked: true },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '完成' }] }],
              },
            ],
          },
          {
            type: 'blockquote',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: '引用' }] }],
          },
          {
            type: 'codeBlock',
            attrs: { language: 'ts' },
            content: [{ type: 'text', text: 'const a = 1;' }],
          },
          { type: 'horizontalRule' },
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [
                  {
                    type: 'tableHeader',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: '列一' }] }],
                  },
                  {
                    type: 'tableHeader',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: '列二' }] }],
                  },
                ],
              },
              {
                type: 'tableRow',
                content: [
                  {
                    type: 'tableCell',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: '甲' }] }],
                  },
                  {
                    type: 'tableCell',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: '乙' }] }],
                  },
                ],
              },
            ],
          },
        ],
      } as any,
      context
    );

    expect(md).toContain('## 小节');
    expect(md).toContain('**粗***斜*~~删~~`码`[链接](https://example.com)');
    expect(md).toContain('- 项目一');
    expect(md).toContain('  - 子项');
    expect(md).toContain('1. 第一');
    expect(md).toContain('- [ ] 待办');
    expect(md).toContain('- [x] 完成');
    expect(md).toContain('> 引用');
    expect(md).toContain('```ts\nconst a = 1;\n```');
    expect(md).toContain('---');
    expect(md).toContain('| 列一 | 列二 |');
    expect(md).toContain('| --- | --- |');
    expect(md).toContain('| 甲 | 乙 |');
  });

  it('builds a zip with a sanitized Chinese filename', async () => {
    const { app } = makeApp();
    const auth = await login(app);
    await app.storage.put('uploads/a1.png', Buffer.from('img'));
    await app.storage.put('thumbnails/b1.png', Buffer.from('png'));
    const res = await app.inject({
      url: '/api/nodes/doc1/export?format=md',
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent('会议纪要-第1版.zip')}`
    );
    const zip = new AdmZip(res.rawPayload);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names).toContain('会议纪要-第1版.md');
    expect(names).toContain('assets/a1.png');
    expect(names).toContain('boards/b1.png');
    expect(zip.readAsText('会议纪要-第1版.md')).toContain('# 会议纪要/第1版');
  });

  it('writes an html zip', async () => {
    const { app } = makeApp();
    const auth = await login(app);
    const res = await app.inject({
      url: '/api/nodes/doc1/export?format=html',
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    const zip = new AdmZip(res.rawPayload);
    expect(zip.readAsText('index.html')).toContain('背景');
  });

  it('omits files that are missing from storage', async () => {
    const { app } = makeApp();
    const auth = await login(app);
    const res = await app.inject({
      url: '/api/nodes/doc1/export?format=md',
      cookies: auth,
    });
    expect(res.statusCode).toBe(200);
    const names = new AdmZip(res.rawPayload).getEntries().map((e) => e.entryName);
    expect(names).toEqual(['会议纪要-第1版.md']);
  });

  it('escapes HTML text', () => {
    const html = toHtml(
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '<script>alert(1)</script>' }],
          },
        ],
      } as any,
      { title: 'X', boardName: () => '', assetPath: (id) => id, boardImagePath: (id) => id }
    );
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('renders HTML blocks and whiteboards', () => {
    const html = toHtml(doc as any, context);
    expect(html).toContain('<h1>背景</h1>');
    expect(html).toContain('<strong>普通</strong>文本');
    expect(html).toContain('<img src="assets/a1.png" alt="图">');
    expect(html).toContain('<img src="boards/b1.png" alt="方案草图">');
  });

  it('requires a session', async () => {
    const { app } = makeApp();
    const res = await app.inject({ url: '/api/nodes/doc1/export?format=md' });
    expect(res.statusCode).toBe(401);
  });

  it('returns 404 for an unknown document and 400 for a folder', async () => {
    const { app } = makeApp();
    const auth = await login(app);
    const missing = await app.inject({
      url: '/api/nodes/missing/export?format=md',
      cookies: auth,
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({
      error: { code: 'NOT_FOUND', message: '文档不存在' },
    });

    const folder = await app.inject({
      url: '/api/nodes/folder1/export?format=md',
      cookies: auth,
    });
    expect(folder.statusCode).toBe(400);
    expect(folder.json().error.code).toBe('INVALID_KIND');
  });
});
