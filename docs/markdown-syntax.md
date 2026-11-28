# 正文语法

正文是 CommonMark + GFM（表格、删除线、任务列表、自动链接），加上 [remark-directive](https://github.com/remarkjs/remark-directive) 指令。指令有三种形态：行内 `:name[文字]{属性}`、独占一行 `::name{属性}`、容器 `:::name … :::`。容器嵌套时外层多加一个冒号。

## 链接与引用

| 写法 | 效果 |
|---|---|
| `:page{#<id>}` | 页面提及，显示目标页面当前的标题；目标删除后显示红链。编辑器里输入 `[[` 可以搜索插入 |
| `:page[自定义文字]{#<id>}` | 用自定义文字链接到页面 |
| `![说明](file:<id>)` | 上传的图片；粘贴或拖入图片会自动上传并插入 |
| `[文件名](file:<id>)` | 上传的其他文件，点击下载 |
| `::view{#<视图 id>}` | 嵌入集合视图（表格或画廊），所有嵌入共享同一个视图定义 |

## 文字样式

| 写法 | 效果 |
|---|---|
| `:span[文字]{.c-red}` | 文字颜色：`gray` `brown` `orange` `yellow` `green` `teal` `blue` `purple` `pink` `red` |
| `:span[文字]{.bg-yellow}` | 背景色，颜色同上；可与文字颜色叠加：`{.c-teal .bg-purple}` |
| `<u>文字</u>` | 下划线 |
| `:emoji[名字]{src="file:<id>"}` | 自定义表情（行内小图） |

另外允许少量 HTML：`ruby` 注音、`details`/`summary`、`kbd`、`sup`/`sub`、`mark`。

## 块

```
:::callout{icon="💡" color="gray_background"}
标注内容；icon 也可以是 file:<id> 或图片地址
:::

:::toggle[可折叠的标题]
折叠内容
:::

:::toggle[折叠标题]{heading=2}
可折叠的二级标题（heading 取 1–4）
:::

::::columns
:::column{ratio=0.4}
左栏
:::

:::column{ratio=0.6}
右栏
:::
::::

::::tabs
:::tab[标签一]
内容一
:::

:::tab[标签二]
内容二
:::
::::

:::table{row-header=true}
| 首列加粗作表头 | A |
| --- | --- |
| 行 | 值 |
:::
```

| 写法 | 效果 |
|---|---|
| `::bookmark{url="…" title="…" description="…"}` | 网页书签卡片 |
| `::video{src="file:<id>"}` | 视频播放器；`src` 也可以是外部地址 |
| `::embed{src="…"}` | 外部嵌入，目前显示为链接卡片 |
| ```` ```ts title="说明" ```` | 代码块，语法高亮（shiki）；`title` 显示为说明文字 |
| ```` ```mermaid ```` | Mermaid 图表（pele 渲染），失败时保留源码并提示原因 |
| ```` ```math ```` | 公式源码（TeX），目前按代码显示 |
| `::toc` | 目录（暂不支持，显示占位） |
| `::notion{type="…" id="…"}` | 从 Notion 迁入、暂不支持的内容，显示「暂不支持」占位，原始类型和 id 保留 |
