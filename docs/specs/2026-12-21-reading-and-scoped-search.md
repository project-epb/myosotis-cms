# 读得省、搜得准

## Goal
Agent 通过 MCP 找页面、读页面时，常要读完几万字的正文才知道它是不是要找的那页，搜索结果也常常跨整个工作区、混杂无关页面。人在后台搜索时同样有「只在这一页底下找」的需要。

## Scope
- In：搜索摘要的兜底、按页面限定搜索范围（MCP 与后台 ⌘K）、`read_page` 的提纲模式、`read_page` 返回最后修改的时间与修改人。
- Out：`list_children` 的 `depth`（逐层翻页已够用，一次拉整棵树反而费 token）、按章节读取正文。

## Decisions
1. 搜索命中只在标题、正文里没有关键词时，摘要取索引正文的开头约 150 字，去掉 Markdown 标记。TSX 页面的索引正文是 description（见 page-components），摘要即 description。
   Why：只有标题时，agent 只能猜内容，或者再 read 一次。
2. 搜索可限定在某个页面的子孙页面里（不含它自己）：MCP `search` 的 `under: 页面ID`，后台接口的 `under` 参数。按读者权限过滤照旧，`total` 只计范围内的命中。
3. 后台 ⌘K 搜索在页面上打开时，输入框旁有一个「仅在『当前页面』下」的开关，默认关闭。
   Why：同 Notion 的「In: 页面」筛选，在大的设定集里找东西不被别处同名内容干扰。
4. MCP `read_page` 加 `outline: true`：不返回正文（`markdown`）与提及，改为返回 `outline`（`#` 到 `###` 标题，按顺序，含层级）、`lead`（第一个标题之前的文字，最多 500 字）、`length`（正文字数）。其余字段（属性、`embed`、`base` 等）照常。
   Why：先看目录和导言再决定读不读全文，长页面省大量 token。
   搜索结果带 `length`（正文字数，TSX 页面为源码字数，与 `read_page` 提纲的 `length` 同一口径）和 `updated_at`：先判断要不要读提纲、内容新不新。
5. `read_page` 返回 `updated_at`（ISO 时间）与 `updated_by`（最后一次修改正文或属性的人的名字）。
   Why：让 agent 知道自己读到的是哪一版、离现在多久；防改错仍靠 `base` 冲突检测与 `edits` 在最新正文上执行。

## Acceptance
- 只有标题命中的搜索结果带非空摘要。
- `search` 带 `under` 时只返回该页面子孙中的命中；后台开关打开时同样。
- `read_page outline:true` 不含 `markdown`，含目录、导言与字数；长页面的返回体积明显变小。
- `read_page` 含 `updated_at`、`updated_by`。
