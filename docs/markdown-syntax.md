# 正文语法

正文是 CommonMark + GFM（表格、删除线、任务列表、自动链接），加上 [remark-directive](https://github.com/remarkjs/remark-directive) 指令。指令有三种形态：行内 `:name[文字]{属性}`、独占一行 `::name{属性}`、容器 `:::name … :::`。容器嵌套时外层多加一个冒号。

## 链接与引用

| 写法 | 效果 |
|---|---|
| `:page{#<id>}` | 页面提及，显示目标页面当前的标题；目标删除后显示红链。编辑器里输入 `[[` 可以搜索插入 |
| `:page[自定义文字]{#<id>}` | 用自定义文字链接到页面 |
| `[自定义文字](page:<id>)` | 同上，标准 markdown 链接写法 |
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

```myo
正文里标注脚注[^1]，名字也可以是文字[^说明]。

[^1]: 脚注定义写在任意位置，统一显示在正文末尾。
[^说明]: 编号按正文中出现的顺序。
```

## 块

编辑器工具栏的「插入」菜单可以直接插入下面这些块。下面每个示例左边是写法，右边是效果。

```myo
文字可以有 :span[颜色]{.c-red}、:span[背景]{.bg-yellow}，也可以 :span[叠加]{.c-teal .bg-purple}。
```

```myo
:::callout{icon="💡" color="gray_background"}
标注内容；icon 也可以是 file:<id> 或图片地址
:::
```

```myo
:::toggle[点击展开]
折叠的内容
:::
```

```myo
:::toggle[可折叠的二级标题]{heading=2}
heading 取 1–4
:::
```

```myo
::::columns
:::column{ratio=0.4}
左栏
:::

:::column{ratio=0.6}
右栏
:::
::::
```

```myo
::::tabs
:::tab[标签一]
内容一
:::

:::tab[标签二]
内容二
:::
::::
```

```myo
:::table{row-header=true}
| 名字 | 等级 |
| --- | --- |
| 首列 | 加粗作表头 |
:::
```

```myo
::bookmark{url="https://example.com" title="示例网站" description="书签卡片"}
```

````myo
```mermaid
flowchart LR
  写作 --> 发布
```
````

| 写法 | 效果 |
|---|---|
| `::bookmark{url="…" title="…" description="…"}` | 网页书签卡片 |
| `::video{src="file:<id>"}` | 视频播放器；`src` 也可以是外部地址。上传视频（包括 iOS 的 .mov 录屏）会自动插入这种写法 |
| `::audio{src="file:<id>"}` | 音频播放器 |
| `::embed{src="…"}` | 外部嵌入，目前显示为链接卡片 |
| ```` ```ts title="说明" ```` | 代码块，语法高亮（shiki）；`title` 显示为说明文字 |
| ```` ```mermaid ```` | Mermaid 图表（pele 渲染），失败时保留源码并提示原因 |
| ```` ```math ```` | 公式源码（TeX），目前按代码显示 |
| `::toc` | 目录（暂不支持，显示占位） |
| `::notion{type="…" id="…"}` | 从 Notion 迁入、暂不支持的内容，显示「暂不支持」占位，原始类型和 id 保留 |
