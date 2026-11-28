# m-doc 设计文档

- 日期：2026-11-28
- 状态：待批准
- 项目目录：`m-doc/`
- 原型：`docs/prototypes/layout-v5.html`（从 Home Repo 的 `.superpowers/` 拷贝留档）

## 1. 背景与目标

想要一个部署在自己局域网里的 Web 云文档：浏览器打开就能写，写作手感接近 Typora——输入 Markdown 语法，当场渲染成排版后的样子，不看见源码符号；需要画图时，在正文里斜杠插入一块 Excalidraw 白板，双击全屏编辑，回到文档后以卡片形式收起。

现成的工具里，Typora 是本地的、没有嵌入白板；语雀是在线的、不在自己的机器上。这个项目要把两边的长处合在本地。

成功的样子：一个人在自己的局域网里，用浏览器持续写自己的文档，所有数据集中在自己机器的一个目录里；停掉服务、拷走整个目录，就是一次完整备份。

## 2. 目标

- 浏览器中的所见即所得编辑器，支持常用 Markdown 语法输入（标题、列表、引用、代码块、表格、任务列表、链接、图片）
- 文档内可通过斜杠菜单插入 Excalidraw 白板；双层交互：正文中显示卡片（可折叠），双击进入全屏编辑
- 文档树管理（文件夹 + 文档的新建、重命名、删除、打开），标题搜索
- 自动保存，刷新不丢内容
- 导出 Markdown（zip，含图片与白板 PNG）和 HTML（zip，含图片）
- 局域网单机部署：一个 Node 进程 + 一个 SQLite 文件 + 一个数据目录
- 访问口令：进入系统前输入口令，正确才放行（单个共享口令，没有用户身份）
- 交付形态：默认提供 Docker 镜像与 docker compose 部署，数据挂卷

## 3. 非目标

- 多用户账号体系、权限分级、分享链接、实时协作（v1 只有一个共享访问口令，没有"用户"概念）
- 移动端布局与触屏优化
- 版本历史、评论、批注
- Markdown 源码模式、逐字节无损往返
- 数学公式、脚注、目录宏、幻灯片
- 离线 PWA、多端同步
- 文档导入（先只做导出）

## 4. 反目标

- 不做成 Notion 克隆：不引入块类型爆炸、数据库视图、模板体系
- 不为了"以后可能要协作"而提前引入 CRDT/Yjs——这会把编辑器内核锁死；将来真要协作时再换内核
- 不追求像素级复刻语雀布局；只取它的配色和视觉语言
- 不引入额外的服务端依赖（Redis、Postgres、对象存储）；备份等于拷贝目录

## 5. 约束

- 单用户、局域网访问；系统入口有访问口令保护，但局域网通常是 HTTP 明文，口令和会话在传输层不加密——不可信网络里应通过反向代理加 HTTPS
- 云原生交付：提供多阶段 Dockerfile 与 docker-compose 示例；配置全部走环境变量，数据目录挂卷，容器本身无状态
- 运行环境无外网也要可用：字体、Excalidraw 静态资源全部自托管，不依赖 CDN
- 浏览器：Chrome / Edge / Safari / Firefox 近两年版本
- Node 22+，包管理用 pnpm
- 数据全部落在 `DATA_DIR`：`m-doc.sqlite`、`uploads/`、`thumbnails/`、`board-files/`
- `DATA_DIR` 必须是本机磁盘（或块设备挂载），不能放 NFS/SMB 网络共享：SQLite 的锁在网络文件系统上不可靠
- 内容规模：单篇正文按 10 万字以内设计；解压后上限 5MB，超过拒绝保存并提示拆分

## 6. 方案选型

### 6.1 编辑器内核：Tiptap（已选）

| 方案 | 说明 | 取舍 |
| --- | --- | --- |
| **Tiptap（ProseMirror）** | 富文本所见即所得，输入 `# `、`**`、`- ` 即时成型；斜杠菜单、自定义节点是成熟扩展方式 | 内部是富文本 JSON，导出 Markdown 需要一次转换（常用语法无损）；光标所在行看不到源码符号 |
| CodeMirror 6 + 内联渲染 | Typora 本身的路线：底层始终是 Markdown 源码，只渲染光标行以外的标记 | 导出绝对无损，但白板块、斜杠菜单、表格都要自己在内核上搭，工作量大数倍，手感偏"源码感" |
| Milkdown | ProseMirror + remark，内核是 Markdown AST，往返更保真 | 社区小，遇坑基本靠自己 |

决定：Tiptap。产品要的是"看起来像 Typora"的写作与嵌入体验，不是逐字节保真的 Markdown；导出用独立序列化器解决。

### 6.2 存储：SQLite（已选）

| 方案 | 说明 | 取舍 |
| --- | --- | --- |
| **SQLite 数据库** | 文档内容（Tiptap JSON）、白板场景、元数据都进库；图片进文件目录 | 实现简单，自动保存和列表查询直接；文档不再是可直接拿走的 `.md`，靠导出补 |
| 文件优先 | 每篇是磁盘上的 `.md`，白板是旁边的 `.excalidraw`，另用索引 | 数据可移植；但要维护文件与索引两份真相，块级结构（白板、图片）存 Markdown 也要额外约定 |

决定：SQLite。产品已明确"背后不一定得是 Markdown"，导出作为独立功能；单人使用没有并发写问题。

规模判断：目标是最长 10 万字/篇。10 万字的 Tiptap JSON 约 0.4–1MB，SQLite 整篇读写没有压力；真正的瓶颈是编辑器在几十万字时的渲染。节点元数据与正文分两张表；正文上传/下载走 gzip；单篇正文解压后上限 5MB。块级存储、对象存储都不做。

### 6.3 白板嵌入：独立表 + 节点引用（已选）

- 方案 A（已选）：白板是独立实体（`boards` 表），Tiptap 自定义节点只存 `boardId` 与折叠状态，名称以 `boards.name` 为准。缩略图、独立保存、以后复用都好做。
- 方案 B：白板场景直接内联进文档 JSON。省一张表，但每次改白板都要重写整篇文档，缩略图和独立接口也没地方放。

### 6.4 白板交互：卡片 + 全屏（已选）

正文中不是常驻画布，而是一张卡片：默认显示缩略图，双击打开全屏 Excalidraw，关闭回到文档；卡片可折叠成一行。这是用户明确描述的交互。

## 7. 技术架构

```
浏览器（React + Vite）
  ├─ 登录页（访问口令）
  ├─ Tiptap 编辑器（文档 JSON、斜杠菜单、白板节点）
  ├─ Excalidraw（按需加载，全屏弹层）
  └─ fetch /api（带会话 Cookie）
        │
Fastify（Node 22, TypeScript）
  ├─ 口令校验 / 会话 Cookie
  ├─ REST API
  ├─ 静态资源（构建后的前端）
  ├─ SQLite（better-sqlite3）
  └─ DATA_DIR/{m-doc.sqlite, uploads/, thumbnails/, board-files/}
```

单仓库、单包结构（不做 workspace 拆分）：

```
m-doc/
  client/            Vite + React + TypeScript
    src/editor/      Tiptap 扩展、白板节点、斜杠菜单
    src/pages/       文档库、文档页
    src/api/         API 客户端
  server/            Fastify + TypeScript
    src/routes/      REST
    src/auth/        口令校验、会话
    src/db/          迁移、查询
    src/export/      Markdown / HTML 序列化
  shared/            前后端共享类型
  data/              运行期数据（gitignore）
  Dockerfile
  docker-compose.yml
  docs/
```

开发时 Vite 代理 `/api` 到 Fastify；构建后 Fastify 托管 `client/dist`。

- 前端：React 18、Vite、Tiptap 3（安装时取最新稳定版）、`@excalidraw/excalidraw`、无 UI 框架（手写 CSS + 设计变量）
- 后端：Fastify、better-sqlite3、`@fastify/static`、`@fastify/multipart`、`archiver`（导出 zip）
- 校验：Zod（请求体与共享类型）
- 测试：Vitest（单测/集成）、Playwright（端到端）
- 文件访问抽象成 storage 接口（本地磁盘驱动）；对象存储（S3/MinIO）不做

### 7.1 访问口令

- 环境变量 `APP_PASSWORD` 必填；启动时缺失直接拒绝启动
- 登录页 `POST /api/auth/login {password}`：timing-safe 比较，成功后设置 HttpOnly 会话 Cookie（`SESSION_SECRET` 签名的 HMAC token，30 天，SameSite=Lax）
- 除 `/api/health`、`/api/auth/*`、登录页及其静态资源外，所有页面与 API 都要求有效会话；未登录的页面请求 302 到 `/login`，API 请求返回 401
- 登录失败限速：同一 IP 每分钟最多 5 次；`POST /api/auth/logout` 清除会话
- 只有一个共享口令，没有用户身份与权限分级

### 7.2 Docker 部署

- 多阶段 `Dockerfile`：`node:22-bookworm-slim` + pnpm；builder 阶段构建前端与后端，runtime 阶段只带生产依赖与构建产物
- 运行用户固定 UID/GID（如 `1000:1000`），compose 里 `user: "1000:1000"`，宿主机对数据目录执行 `chown -R 1000:1000 ./data`；`DATA_DIR` 权限 0700，避免 `readonly database`
- `docker-compose.yml`：`./data:/data` 卷、`APP_PASSWORD`、`SESSION_SECRET`、`PORT=8080`、`restart: unless-stopped`、healthcheck 访问 `/api/health`
- 全部配置走环境变量：`DATA_DIR`、`PORT`、`HOST`、`APP_PASSWORD`、`SESSION_SECRET`
- 容器内监听 `HOST=0.0.0.0`，对外暴露由 compose 端口映射控制；反向代理场景设置 `trustProxy`，限速按真实 IP 统计
- 优雅关闭：SIGTERM → 停止接收请求 → 等待在途保存完成 → `PRAGMA wal_checkpoint(TRUNCATE)` → 关闭 SQLite → 退出；compose 预留 `stop_grace_period`
- `.dockerignore` 排除 `node_modules`、`data/`、`.git`、`dist/`、日志，避免把数据库和依赖打进镜像
- SQLite 只有一个写者：容器按单副本运行，不做多副本共享同一个库

## 8. 设计变量（取自语雀线上样式表）

```css
--green-50:#ecfaf4;  --green-100:#daf6ea; --green-200:#c7f0df;
--green-500:#0bd07d; --green-600:#00b96b; --green-700:#009456;
--grey-100:#fafafa;  --grey-200:#f4f5f5;  --grey-300:#eff0f0;
--grey-400:#e7e9e8;  --grey-500:#d8dad9;  --grey-700:#8a8f8d;
--grey-800:#585a5a;  --grey-900:#262626;
```

- 主色 `#00B96B`，按钮悬停 `#009456`
- 悬停底 `#EFF0F0`，分割线 `#E7E9E8`，侧栏底 `#FAFAFA`
- 正文 `#262626`，次要 `#8A8F8D`
- 字号：正文 16px / 行高 27.84px；文档标题 36px/50px 700；章节标题 24px/34px 700；界面文字 13–14px
- 圆角：按钮、输入框、树项 6px；卡片 6px
- 字体：`"Chinese Quote", -apple-system, system-ui, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`

选中态按用户偏好：**绿色文字，不铺彩色底**；悬停是中性灰底 `#EFF0F0`。

## 9. 界面与交互

### 9.1 布局

- 左：240px 文件树（工作区名、搜索、新建文档、树、设置）
- 中：顶栏 48px + 正文列 700px 居中
- 右：210px 目录大纲，可收起；收起后顶栏保留「☰ 目录」按钮

### 9.2 文档树

- 文件夹与文档两级以上嵌套（`parent_id` 自引用）
- 移动节点时服务端校验：目标父节点不能是自身或自身后代，防止树成环
- 新建文档 / 新建文件夹 / 重命名（行内）/ 删除（确认，级联删除白板与附件）
- v1 不做拖拽排序；新建时排在末尾，后续加"上移/下移"或拖拽

### 9.3 编辑器

- Tiptap 扩展：StarterKit（标题、列表、引用、代码块、分割线、历史）、Link、Image、Table、TaskList/TaskItem、Placeholder、自定义 Whiteboard 节点、自定义 Slash 命令
- 标题：独立字段 `nodes.title`，在正文上方单独一行输入，不进入 Tiptap 内容；文档树重命名与标题输入框改的是同一个字段；导出时作为 H1 输出，大纲不包含标题
- Markdown 输入规则：`# `~`###### `、`- `、`* `、`1. `、`> `、` ``` `、`**粗体**`、`*斜体*`、`~~删除线~~`、`[文字](链接)`
- 斜杠菜单：输入 `/` 弹出，支持键盘上下选择；条目：白板、图片、表格、代码块、引用、分割线、待办列表
- 粘贴/拖入图片：自动上传后插入图片节点
- 代码块：v1 做等宽样式；语法高亮作为可选项，留给实现者定（推荐 lowlight，只打包常用语言）

### 9.4 右侧目录

- 从文档 JSON 提取标题（H1–H3），点击滚动到对应位置
- 滚动时用 IntersectionObserver 高亮当前项
- « 收起；状态存 localStorage；默认展开（实现者可按需要改为默认收起，但需在评审时提出）

### 9.5 自动保存

- 文档内容变化后防抖 800ms 保存；顶栏状态：`保存中… / 已保存 / 保存失败，重试`
- 传输压缩：正文 PUT 用 `Content-Encoding: gzip`（浏览器 `CompressionStream`，不支持时退回明文）；服务端用 `preParsing` 钩子解压并限制解压后 5MB；响应统一由 `@fastify/compress` 按 `Accept-Encoding` 压缩
- 保存失败自动退避重试；`beforeunload` 用 `fetch(..., {keepalive:true})` 兜底
- 多标签冲突：保存正文时带 `baseUpdatedAt`，服务端与当前 `doc_contents.updated_at` 不一致则返回 409；前端提示"另一个标签页已更新"，让用户刷新或强制覆盖
- 白板保存独立：编辑时防抖 600ms，关闭弹层时强制保存一次

### 9.6 登录页与其他状态

- 登录页：居中卡片，口令输入框 + 错误提示；登录成功后回到原页面
- 文档库空状态：没有文档时显示"新建第一篇文档"
- 快捷键：`/` 斜杠菜单、`Ctrl/Cmd+B/I/U` 加粗/斜体/下划线、`Ctrl/Cmd+Z` 撤销、`Ctrl/Cmd+S` 立即保存
- 404 / 加载失败：给出提示和"返回文档库"

## 10. 数据模型

```sql
CREATE TABLE nodes (
  id          TEXT PRIMARY KEY,
  parent_id   TEXT REFERENCES nodes(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('doc','folder')),
  title       TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE doc_contents (
  node_id        TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,
  content        TEXT NOT NULL,      -- Tiptap JSON
  schema_version INTEGER NOT NULL DEFAULT 1,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE boards (
  id           TEXT PRIMARY KEY,
  node_id      TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  scene        TEXT NOT NULL,       -- Excalidraw scene JSON（不含图片二进制）
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE board_files (
  file_id     TEXT NOT NULL,
  board_id    TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  path        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (board_id, file_id)
);

CREATE TABLE assets (
  id          TEXT PRIMARY KEY,
  node_id     TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  path        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
```

- 标题只存在 `nodes.title`，由编辑器顶部的标题输入框直接修改；正文在 `doc_contents.content`，与节点 1:1，树查询只读 `nodes`，不会扫到大字段
- 10 万字/篇的预期下，正文单行约 0.4–1MB；gzip 只用在传输层，库里仍是可读的 JSON 文本
- 缩略图存文件：`DATA_DIR/thumbnails/{boardId}.png`，不存库
- 白板节点 attrs：`{ boardId, collapsed }`；名称只在 `boards.name`，卡片渲染时从文档返回的白板列表里取
- `board_files` 用 `(board_id, file_id)` 复合主键：Excalidraw 的 fileId 只在单个场景内唯一，跨文档复制会重复；文件落在 `board-files/{boardId}/{fileId}`
- `doc_contents.schema_version` 记录 Tiptap JSON 版本，后续增删扩展节点时按版本迁移
- `nodes.updated_at` 用于文档树展示/排序，标题或正文变化都更新；`doc_contents.updated_at` 只用于保存冲突检测
- 迁移：`user_version` + `server/src/db/migrations/*.sql`，启动时按序执行

## 11. API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，无需登录 |
| POST | `/api/auth/login` | `{password}` → 会话 Cookie；失败限速 |
| POST | `/api/auth/logout` | 清除会话 |
| GET | `/api/auth/status` | 当前是否已登录 |
| GET | `/api/tree` | 返回嵌套节点树（id、parentId、kind、title、updatedAt） |
| POST | `/api/nodes` | `{parentId?, kind, title}` 新建 |
| PATCH | `/api/nodes/:id` | `{title?, parentId?, sortOrder?}` |
| DELETE | `/api/nodes/:id` | 级联删除白板、附件与文件 |
| GET | `/api/nodes/:id` | 节点（含正文）+ 其白板列表（id、name、updatedAt） |
| PUT | `/api/nodes/:id/content` | 保存 Tiptap JSON，支持 `Content-Encoding: gzip`；带 `baseUpdatedAt`，过期返回 409 |
| POST | `/api/nodes/:id/boards` | `{name}` 新建白板，返回 board |
| GET | `/api/boards/:id` | 白板场景 |
| PUT | `/api/boards/:id` | `{scene?, name?}` |
| PUT | `/api/boards/:id/thumbnail` | PNG 二进制，写缩略图文件 |
| DELETE | `/api/boards/:id` | 删除白板、缩略图与 board_files |
| GET | `/api/boards/:id/thumbnail` | 返回 PNG，带 `ETag`/`Last-Modified` |
| PUT | `/api/boards/:id/files/:fileId` | 上传白板内图片（二进制） |
| GET | `/api/boards/:id/files/:fileId` | 读取白板内图片 |
| GET | `/api/boards/:id/files` | 图片文件元数据列表 |
| POST | `/api/boards/:id/copy` | `{targetNodeId}` 复制白板及其文件到目标文档 |
| POST | `/api/nodes/:id/assets` | multipart 上传图片，返回 `{url}` |
| POST | `/api/assets/:id/copy` | `{targetNodeId}` 复制图片文件到目标文档 |
| GET | `/api/assets/:id` | 返回原图（带缓存头） |
| GET | `/api/search?q=` | 标题包含匹配（v1） |
| GET | `/api/nodes/:id/export?format=md\|html` | 导出 |

约定：错误统一 `{error:{code,message}}`；时间戳用毫秒整数；写操作返回更新后的实体；除 `/api/health` 与 `/api/auth/*` 外，所有接口都要求有效会话。

边界：`GET /api/nodes/:id` 对文件夹返回 `content: null`；对文件夹调 `PUT .../content` 返回 400；`PATCH /api/nodes/:id` 移动节点时拒绝成环。

## 12. 白板

### 12.1 创建

斜杠菜单选「白板」→ 调 `POST /api/nodes/:id/boards`（默认名"白板 · 未命名"）→ 插入白板节点 → 立即打开全屏编辑器。

### 12.2 卡片

```
┌────────────────────────────────────┐
│ 白板 · 会议草图          ▾    ⋯   │
│ ┌────────────────────────────────┐ │
│ │         缩略图（PNG）           │ │
│ └────────────────────────────────┘ │
└────────────────────────────────────┘
```

- 双击卡片 → 全屏弹层
- `▾` 折叠成一行（折叠状态随文档保存）
- `⋯`：重命名、删除
- 白板不存在（引用失效）→ 卡片显示"白板已删除"

### 12.3 全屏编辑

- 顶栏：白板名称（可改）、关闭按钮
- 主体：官方 `<Excalidraw>` 组件，默认工具、网格、撤销重做全部保留
- 打开时懒加载 `@excalidraw/excalidraw`（代码分割）
- 保存：新增图片先上传到 `PUT /api/boards/:id/files/:fileId`，全部成功后再按防抖 600ms 保存场景；上传失败重试，加载时缺文件显示占位；关闭弹层时强制保存一次
- 缩略图：关闭时 `exportToBlob({format:'png'})` → `PUT /api/boards/:id/thumbnail`
- 静态资源：复制 Excalidraw 字体与资源到 `client/public/excalidraw-assets/`，设置 `EXCALIDRAW_ASSET_PATH`，保证局域网无外网可用
- 白板内允许插入图片（Excalidraw 的 image 元素）。图片**不进 scene JSON**：客户端在 `onChange` 里取出 `files`，把新增文件按 fileId 传到 `PUT /api/boards/:id/files/:fileId`，场景只存元素与 fileId；打开白板时先拉文件列表与二进制，转成 data URL 再交给 Excalidraw，保证离线可用
- 限制：单张图片 ≤10MB、单个白板的图片总量 ≤50MB；scene JSON 本身不再受图片体积影响

### 12.4 删除

- 卡片菜单删除：确认后 `DELETE /api/boards/:id`，并从文档移除节点
- 删除文档/文件夹：数据库级联删除，服务端同时清理缩略图、`board_files` 与 `assets` 文件
- 不在保存时做"孤儿白板"扫描：保存是高频操作，不能在里面做破坏性删除（多标签、旧草稿都可能误删别的标签刚建的白板）。白板只通过卡片菜单或删除文档来删除；若撤销让已删白板的节点复活，卡片显示"白板已删除"；长期遗留的孤儿由手动清理命令处理（第 20 节）
- 复制粘贴不影响归属：文档内复制是同一个 boardId 的多个引用；跨文档复制走 12.5 的复制接口，目标文档得到独立副本

### 12.5 跨文档复制

- 粘贴白板节点时，客户端统一调 `POST /api/boards/:id/copy {targetNodeId}`；服务端判断：来源与目标同一篇文档就原样返回，不同就复制 scene、`board_files` 与缩略图，返回新 board。复制后两篇文档各有一份，互不影响
- 粘贴图片节点时同样调 `POST /api/assets/:id/copy {targetNodeId}`；同文档原样返回，跨文档复制文件与记录，重写 `src`
- 文档内复制/粘贴：同一 boardId/assetId 的普通引用，不复制

## 13. 导出

- **Markdown**：生成 zip
  - `{标题}.md`：第一行输出 `# {标题}`，然后是正文、列表、表格、代码块、链接；图片指向 `assets/...`；白板节点输出 `![白板名称](boards/{boardId}.png)`
  - `assets/`：文档引用的原图
  - `boards/`：白板 PNG
- **HTML**：生成 zip（`index.html` + `assets/`），图片走相对路径；不再做单文件内联
- 文件名：清洗标题里的 `/ \ : * ? " < > |` 与控制字符，空标题用"未命名"；同名时追加序号

导出是同步接口（单人、文档规模有限）；超时或大文档留给实现者优化。

## 14. 图片与附件

- 允许 png / jpg / gif / webp，单文件上限 20MB；按普通文章 ≤20 张、单张约 1MB 设计，单篇附件预计 20–50MB 量级
- **不支持 SVG**：`/api/assets/:id` 以同源方式返回 SVG 会执行其中脚本
- 存 `DATA_DIR/uploads/{assetId}.{ext}`，通过 `/api/assets/:id` 访问；响应带 `X-Content-Type-Options: nosniff`
- 插入图片时写入 `assets` 表，记录归属文档，便于删除清理
- v1 不做"从正文移除图片就删文件"的回收：撤销、多标签下误删的风险大于收益；文件只在删除文档/文件夹时清理，或由手动清理命令处理（第 20 节）

## 15. 错误与边界

- 保存失败：顶栏红色提示 + 自动重试；不阻塞继续输入
- 白板写入失败：弹层内提示，保留本地状态，可再次保存
- 上传超限/类型不符：toast 提示
- 404 文档：跳回文档库并提示
- SQLite 开 WAL、`busy_timeout`；单进程读写足够
- 跨文档粘贴：白板与图片会自动复制成目标文档的独立副本（见 12.5）；复制失败时提示并保留占位，不写入坏引用
- 保存冲突：两个标签页同时编辑，后保存的收到 409，提示用户刷新或覆盖
- 白板内图片文件缺失：卡片与画布显示占位，不阻塞编辑

## 16. 测试

- 单测：Markdown 序列化、HTML 序列化、大纲提取、树构建
- 集成：API 增删改查、级联删除、导出 zip 内容、口令登录与拦截、白板图片文件、跨文档复制、多标签保存冲突 409、移动文件夹成环被拒、清理命令 dry-run/apply（临时 SQLite）
- 端到端（Playwright）：
  0. 未登录被拦到登录页，口令正确后进入
  1. 新建文档 → 输入 Markdown 语法 → 刷新后内容仍在
  2. 斜杠插入白板 → 全屏画一笔 → 关闭 → 卡片缩略图出现 → 刷新后仍在
  3. 目录点击滚动、当前项高亮
  4. 导出 Markdown / HTML

## 17. 风险

- Tiptap 的 Markdown 输入规则不如 Typora 完整（例如部分嵌套语法），这是选型的已知折损
- Excalidraw 包体较大：必须按需加载，否则首屏很慢
- `better-sqlite3` 是原生模块，Node 大版本升级时需要重编译
- 局域网默认 HTTP：口令和会话在链路上是明文，不可信网络里应通过反向代理加 HTTPS
- SQLite 只适合单副本：容器不能水平扩容共享同一个库，这是有意的取舍
- 无版本历史：误删不可恢复，删除操作要有明确确认
- 超大文档：按 10 万字/篇设计；解压后 5MB 上限兜底；几十万字的瓶颈在编辑器渲染，块级存储不在 v1
- 孤儿数据只能手动清理（第 20 节），不做自动回收；长期不跑会占磁盘

## 18. 留给实现者的决定

- Tiptap / Excalidraw / React 的具体版本（安装时取最新稳定版即可）
- 代码块是否带语法高亮（推荐 lowlight，常用语言）
- 图标方案（内联 SVG 或轻量图标库，不引重型 UI 框架）
- 文档树是否补"上移/下移"；拖拽明确留到后续
- 导出 zip 的具体目录命名细节
- 口令会话的具体实现（自签 HMAC Cookie 或现成会话库）
- 打包与部署方式（Docker 是默认交付；也支持直接 `node` 运行）

## 19. 备份与恢复

- 数据都在 `DATA_DIR`：`m-doc.sqlite`、`uploads/`、`thumbnails/`、`board-files/`
- 备份：停掉服务 → 整个目录拷贝/打包。**运行中直接拷贝不保证一致**（数据库快照与文件目录可能对不上），v1 不提供在线备份
- 恢复：停服务 → 用备份覆盖目录 → 启动
- v1 不做一键备份按钮，也不做自动快照；备份是运维动作，不是产品功能

## 20. 维护命令

- `pnpm cleanup`（默认 dry-run，只打印清单）与 `pnpm cleanup --apply`（真正删除）
- 必须在服务停止时运行，避免与保存竞争
- 扫描范围：
  - 所有 `doc_contents` 里引用的 boardId 与 `/api/assets/:id`
  - 每个 `boards.scene` 里引用的 fileId
  - 数据库里没有记录的文件（`uploads/`、`thumbnails/`、`board-files/`）
- `--apply` 删除无人引用的 `boards`、`board_files`、`assets` 及其文件；先输出将删除的清单
- 这是"保存时不做破坏性 GC"的配套：孤儿只在这里清，不自动删
