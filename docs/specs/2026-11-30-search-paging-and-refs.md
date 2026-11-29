# 搜索分页与 MCP 引用信息

## 目标

MCP 和 CMS 的搜索都固定截断在 20 条，没有总数，调用方不知道还有没有更多；摘要里残留 `![]`。MCP 读页面和查集合时，只能看到 `:page{#id}` 里的 id，看不到标题，也看不到哪些页面引用了它；CMS API 早已提供这两项。

## 范围

- 包含：搜索分页（MCP、CMS、后台共用）；索引文本清理；MCP `read_page` 与 `query_collection` 的提及标题和反链。
- 不包含：Agent 新建和维护 collection（另行对齐）；CMS 的按属性筛选。

## 决定

1. 搜索的可见性和工作区范围在 SQL 里过滤（可见性列表 + 递归 CTE 限定子树），返回 `{ total, hits }`，按 `limit`、`offset` 分页。
   理由：先取再逐条判断权限，算不出准确的总数，逐条查父链也慢。
2. MCP `search` 增加 `limit`（默认 20，最大 50）和 `offset`，返回 `total`。CMS `/spaces/:rootId/search` 增加同名查询参数，返回体增加 `total`。后台搜索的行为不变。
3. 建索引时，图片（`![说明](…)`，上传的和外链的都算）和文件链接（`[文字](file:…)`）只保留文字。已有页面用 rematerialize 重建一遍。
4. MCP `read_page` 增加：
   - `mentions`：正文和文本属性里每个被提及的页面 id → 标题。不可见或已删除的为 `null`。
   - `backlinks`：链接到本页的页面 `{id, title}`。
   - `referenced_by`：按集合和属性分组的关系来源。
   只列出当前 token 能读到的页面。
   理由：与 CMS 的 `refs.pages`、`backlinks`、`referencedBy` 含义一致；原文中的 `:page{#id}` 不改写，免得模型写回时把标题固化成自定义文字。
5. MCP `query_collection` 增加顶层 `mentions`，覆盖返回的各行文本属性。

## 验收

- 搜一个高频词：`total` 大于 20，用 `offset` 能翻到后面；绑定工作区的 token 和公开读者只看到自己范围内的结果，总数也只算这些。
- 重建索引后，摘要里不再出现 `![]`。
- `read_page` 读丽天荣：`mentions` 里有「棕色碱水面条烹饪指南」；读被链接的页面，`backlinks` 里有丽天荣。
- `query_collection` 读序列索引：`mentions` 能解析出「主宰世界主」里的 id。
