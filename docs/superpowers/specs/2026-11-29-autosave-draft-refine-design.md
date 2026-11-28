# 自动保存草稿与白板失败提示 - 设计文档

- 日期：2026-11-29
- 状态：已批准
- 项目：m-doc
- 依据：最终审查留下的 Medium（大文档关闭竞态）与两个 Low（每键写 IndexedDB、白板失败提示残留）

## 1. 意图

自动保存已经具备：800ms 防抖、前端串行保存、409 冲突处理、卸载时 flush、keepalive 尽力而为、IndexedDB 草稿兜底。这次只收紧三处：

- 草稿从“每敲一个字写整篇”改成“跟着保存走”，减少无谓的整篇序列化和写盘。
- 修掉“保存进行中又敲字、随后立刻关闭大文档”时，草稿带旧版本号被误判为过期、丢掉最后一笔的竞态。
- 白板关闭保存失败后，如果后台保存随后成功，失败提示要自动消失。

keepalive 保留为小文档的优化，不承担正确性；不加后端保存队列。

## 2. 目标与非目标

**目标**

- 草稿写入点与保存请求对齐：每次真正发 PUT 前写一次草稿，`onChange` 不再写。
- 保存成功后：没有更新的编辑则清草稿；有更新的编辑则用新版本号重写最新文档。
- `pagehide` / `beforeunload` 仍立即写草稿；`beforeunload` 仍尝试 keepalive。
- 白板场景保存成功后清 `saveError` / `closeFailed`，失败保持弹层打开、可重试/放弃。

**非目标**

- 不加后端保存队列。
- 不改 800ms 防抖、串行保存、409 冲突语义。
- 不改白板上传/缩略图/关闭流程，只改提示的生命周期。
- 不改服务端。

## 3. 方案选型

| 方案 | 说明 | 取舍 |
| --- | --- | --- |
| **A（已选）草稿跟着保存走** | 草稿写入点从 `onChange` 移到保存前；成功清除或按新版本重写；卸载时立即写 | 崩溃最多丢不到 800ms 输入；正常关闭/刷新仍有草稿兜底；改动集中在 DocPage |
| B 所有写入走一条队列 | 网络保存与草稿写入共用一个写入队列 | 网络保存已串行，草稿只需“最新覆盖写”；多一层队列不解决新问题 |
| C 保留每键写入，改增量/压缩 | 只写变化的部分或压缩后写 | 实现复杂、收益小，IndexedDB 仍要整条记录读改写 |

后端队列单独评估过：单人、800ms 防抖、前端已串行；服务端请求必须落库才能返回，队列不会让单个请求更快，100 深还会占用大量内存。若将来出现多标签/多设备突发，再按“按文档合并、深度 1”实现。

## 4. 设计

### 4.1 草稿写入时机

- `DocPage.saveContent` 在调用 `api.saveContent` 之前，用当前 `doc` 和 `currentUpdatedAtRef.current` 写一次草稿（`draftStore.put`）。
- `handleEditorChange` 只更新 `latestDocRef` / `dirtyRef` / 编辑器状态并调用 `schedule(doc)`，不再调用 `persistDraft()`。
- `pagehide` 与 `beforeunload` 仍调用 `persistDraft()`，保证关闭/刷新时拿到最新快照。

### 4.2 保存成功后的草稿处理

保存返回 `updatedAt` 后：

- 若 `latestDocRef.current === doc`：没有更新的编辑，清草稿。
- 否则：用 `latestDocRef.current` 和新的 `updatedAt` 重写草稿，保证刷新时 `isDraftNewer(draft, serverUpdatedAt)` 成立。
- 清草稿失败不回滚保存结果；最多留下一条可用版本号比较的旧草稿。

### 4.3 白板失败提示

- `flushScene()` 成功后（防抖保存与关闭保存两条路径）把 `saveError` 置 `null`，`closeFailed` 置 `false`。
- 失败时维持现有行为：关闭路径不关弹层、显示中文错误、提供「重试 / 放弃修改」。

### 4.4 keepalive 与卸载

- `beforeunload`：`flushKeepalive()` + `persistDraft()`。
- `pagehide`：`persistDraft()`。
- SPA 内切换文档：`flushOnUnmount()` 用普通请求写旧文档。
- keepalive 仅对小于浏览器 64 KiB 配额的文档有效，属优化；正确性由草稿与卸载 flush 保证。

## 5. 约束

- 不改服务端、数据库、API。
- 保持现有中文提示与设计变量。
- 现有 133 个单测、类型检查、构建、2 个 E2E 必须保持通过；新增覆盖草稿时机/清除/重写、竞态、白板提示清除。

## 6. 留给实现者

- 草稿写入失败时的日志/忽略策略（现有实现忽略，保持一致即可）。
- 测试里对 `draftStore` 的注入方式（现有模块级单例，测试可换内存实现或 mock）。
- 是否需要把 `isDraftNewer` 的比较对象从 `node.updatedAt` 扩展到 `savedAt`（当前设计不要求）。
