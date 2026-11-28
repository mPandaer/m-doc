# m-doc

单用户文档与白板应用：文档编辑（TipTap）、Excalidraw 白板、图片与附件、导出。
后端为 Node.js + Fastify，数据保存在本地 SQLite 与磁盘目录中，不依赖 CDN 或对象存储。

## 快速开始（Docker Compose）

要求：Docker 24+ 与 Docker Compose v2（`docker compose version`）。

```bash
# 1. 准备配置
cp .env.example .env

# 2. 生成会话密钥并填入 .env
openssl rand -hex 32   # 把输出写到 SESSION_SECRET
#    APP_PASSWORD 设置为你自己的访问口令，SESSION_SECRET 必须是长随机字符串

# 3. 首次运行：创建数据目录并交给容器用户（UID/GID 1000）
mkdir -p ./data
sudo chown -R 1000:1000 ./data

# 4. 构建并启动
docker compose up -d --build
```

浏览器打开 <http://localhost:8080>，使用 `.env` 中的 `APP_PASSWORD` 登录。

常用命令：

```bash
docker compose logs -f        # 查看日志
docker compose ps             # 查看状态（healthy 表示 /api/health 正常）
docker compose down           # 停止并删除容器，./data 保留
docker compose up -d --build  # 更新代码后重新构建启动
```

## 数据目录与权限

- 容器以非 root 用户 `1000:1000` 运行，`docker-compose.yml` 把宿主机的 `./data` 挂载到容器内 `/data`。
- 宿主机上的 `./data` 必须可被 UID/GID 1000 写入；首次运行或从备份恢复后执行：

  ```bash
  sudo chown -R 1000:1000 ./data
  ```

- 数据目录必须位于本机磁盘，不要放在 NFS、SMB 等网络共享上（SQLite 与 WAL 需要可靠的本地文件系统）。
- 目录内容：`m-doc.sqlite`（数据库）、`uploads/`、`thumbnails/`、`board-files/`。请整体备份，不要只拷贝数据库文件。

## 备份

先停止容器，确保 WAL 已落盘，再复制整个数据目录：

```bash
docker compose stop m-doc

tar czf "m-doc-backup-$(date +%Y%m%d-%H%M%S).tar.gz" ./data

docker compose start m-doc
```

也可以直接 `cp -a ./data ./data-backup`。不要在容器运行且正在写入时只拷贝 SQLite 主文件，否则可能丢失 WAL 中尚未合并的数据。

## 恢复

```bash
docker compose stop m-doc

# 保留当前数据以便回退
mv ./data ./data.before-restore

tar xzf m-doc-backup-YYYYmmdd-HHMMSS.tar.gz   # 还原出 ./data
sudo chown -R 1000:1000 ./data

docker compose start m-doc
```

确认数据正常后再删除 `./data.before-restore`。

## 自动保存与刷新兜底

- 正文修改后防抖 800ms 自动保存，顶栏显示「保存中…／已保存／保存失败」；`Ctrl/Cmd+S` 可立即保存。
- 关闭或刷新页面时，客户端还会尝试一次 `keepalive` 的 PUT 兜底。受浏览器限制，`fetch(..., { keepalive: true })` 的请求体上限约为 64KB，而单篇正文按 0.4–1MB 设计，所以这次兜底对大文档并不可靠。
- 真正的兜底是浏览器本地的 IndexedDB 草稿缓存：每次调度保存以及 `pagehide` 时，都会按文档 id 写入最新正文；下次打开该文档时，如果草稿比服务端内容更新，会先恢复草稿并重新安排保存。保存成功后会清除对应草稿。

## 清理未引用的文件

清理命令会扫描文档与白板引用，找出没有被引用的上传文件与缩略图。默认只输出预演清单，加 `--apply` 才真正删除。

在开发检出目录中运行（需要先安装开发依赖 `pnpm install`），并先停止容器：

```bash
docker compose stop m-doc

DATA_DIR=./data pnpm cleanup            # 预演，不删除任何文件
DATA_DIR=./data pnpm cleanup --apply    # 确认清单后执行删除

docker compose start m-doc
```

如扫描发现有文档内容无法解析，`--apply` 会默认拒绝执行；请先修复或备份数据，确需跳过时使用 `--force`。

## 反向代理与 HTTPS

应用本身只监听明文 HTTP。局域网内可以直接访问；在不可信网络中，应把服务放在 Nginx、Caddy 等反向代理后并提供 HTTPS，避免访问口令和会话 Cookie 以明文传输。

- 代理需转发到 `http://127.0.0.1:8080`，并保留 `Host` 与 `X-Forwarded-For`。
- 登录接口按请求来源 IP 限制失败次数（每分钟 5 次）。应用直接读取 Fastify 的 `req.ip`；如果部署在反向代理后，所有请求都会显示为代理的 IP，默认会把所有用户计入同一个限速桶。
- 因此反向代理场景需要启用 Fastify 的 `trustProxy`（只信任自己的代理），让限速按真实客户端 IP 统计。当前版本尚未通过环境变量暴露该开关，直接部署在代理后时请留意此限制。

## 不使用 Docker（可选）

需要 Node.js 22+ 与 pnpm 12：

```bash
pnpm install
pnpm build
cp .env.example .env   # 设置 APP_PASSWORD 与 SESSION_SECRET
node dist/server/index.js
```

默认监听 `0.0.0.0:8080`，数据目录由 `DATA_DIR` 指定。

## 配置项

| 环境变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `APP_PASSWORD` | 是 | — | 登录访问口令 |
| `SESSION_SECRET` | 是 | — | 会话签名密钥，使用长随机字符串 |
| `DATA_DIR` | 否 | `./data` | 数据目录；Compose 中固定为 `/data` |
| `HOST` | 否 | `0.0.0.0` | 监听地址 |
| `PORT` | 否 | `8080` | 监听端口 |

健康检查接口：`GET /api/health`，无需登录，正常返回 `{"ok":true}`。容器停止时会收到 `SIGTERM`，服务关闭连接、执行 WAL checkpoint 后退出（Compose 配置了 15 秒的停止宽限期）。
