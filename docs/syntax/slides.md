# 幻灯片

幻灯片的正文是 Markdown，写法与 [Slidev](https://cn.sli.dev/guide/syntax) 相同，现有的 Slidev 文件可以直接贴进来。从「新建 → 幻灯片」创建；已有的页面可以在右上角「⋯」里打开「作为幻灯片」，再点一次就变回普通页面，正文不变。

每一页内部可以使用普通页面的全部语法，包括图片、分栏、折叠、`::include` 和 React 组件。

## 分页

`---` 独占一行，开始新的一页。`---` 的下一行紧接着写设置时，到下一个 `---` 为止都是这一页的设置，格式为 YAML；没有设置就空一行。

```md
---
theme: <主题页 ID>
---

# 标题

副标题

---

## 第二页

- 第一点
- 第二点

---
layout: two-cols
---

左边

::right::

右边

<!-- 写在一页末尾的注释是讲者备注，只在演讲者视图里显示 -->
```

`::right::` 独占一行，表示后面的内容放进布局的 `right` 位置；`::default::` 切回默认位置。

## 每页的设置

| 设置 | 作用 |
| --- | --- |
| `layout` | 布局。第一页默认为 `cover`，其余默认为 `default` |
| `class` | 给这一页加类名，供样式页使用 |
| `background` | 背景：颜色、渐变、图片网址或 `upload:<文件 ID>` |
| `colorSchema` | 这一页固定为 `light` 或 `dark`，例如深色背景配 `dark`，文字就会变浅。写在第一页时对整份生效 |
| `image` | `image`、`image-left`、`image-right` 布局的图片 |
| `hide: true` | 放映时跳过这一页；公开页面、搜索和 CMS API 里都没有它，后台和 `/api/v1` 仍能看到 |

其他设置会作为参数交给布局。

## 布局

| 布局 | 用途 |
| --- | --- |
| `default` | 标题和正文 |
| `cover`、`intro`、`section`、`end` | 封面、介绍、章节页、结束页 |
| `center`、`statement`、`fact`、`quote` | 居中、一句话、一个数字、引文 |
| `two-cols` | 左右两栏，右栏写在 `::right::` 后面 |
| `two-cols-header` | 上方标题，下方两栏写在 `::left::` 和 `::right::` 后面 |
| `image`、`image-left`、`image-right` | 整页图片，图片在左，图片在右 |
| `full` | 没有边距 |

## 逐步出现

放映时按一下出现一步：

```md
:::clicks
- 先出现这一条
- 再出现这一条
:::

:::click
最后出现这一整块。
:::
```

不支持 Vue 组件和 `<v-click>` 标签：标签会被忽略，里面的内容直接显示。

## 放映

方向键、空格或点击翻页，`F` 全屏，`O` 总览，`Esc` 退出。控制条上还有两个工具：

- **选择文字**（`S`）：打开后可以拖选和复制文字，点击不再翻页。
- **激光笔**（`L`）：红点跟着鼠标。在演讲者视图里使用时，红点显示在放映窗口上。

演讲者视图和放映窗口要在同一台电脑的同一个浏览器里打开，才会同步。

## 整份的设置

写在第一页的设置里：

| 设置 | 作用 |
| --- | --- |
| `theme` | 主题页的 ID |
| `themeConfig` | 颜色和字体，见下 |
| `aspectRatio` | 宽高比，默认 `16/9` |
| `canvasWidth` | 画布宽度，默认 `980`；数字越小，字显得越大 |
| `colorSchema` | 固定为 `light` 或 `dark`，默认跟随读者 |
| `defaults` | 每一页的默认设置 |

```yaml
themeConfig:
  primary: "#5d8392"
  background: "#fbfaf7"
  text: "#222"
  font: Georgia, serif
```

颜色里有 `#`，要加引号，否则 YAML 会把它当作注释。

<details>
<summary>制作主题</summary>

主题是一个普通页面，正文用来写说明，它的子页面决定幻灯片的样子：

- **布局**：标题是布局的名字，例如标题为 `cover` 的子页面就是 `cover` 布局，会代替同名的内置布局。
- **样式页**：全部生效，只作用于使用这个主题的幻灯片。

布局可以用 Markdown 写：`::slot` 是这一页的内容，`::slot{name="right"}` 是 `::right::` 后面的内容，`:param[名字]` 是设置里的值。

```md
::::columns
:::column{ratio=0.3}
:param[chapter]
:::
:::column{ratio=0.7}
::slot
:::
::::
```

也可以用 React 组件写：`children` 是这一页的内容，`::right::` 后面的内容是名为 `right` 的 prop，设置里的值是同名的 prop。

样式页里可以用这些选择器和变量：

```css
:root { --slide-primary: #5d8392; }
.slide { padding: 40px; }
.slide-cover { background: var(--slide-image) center / cover; }
.slide-slot-right { border-left: 2px solid var(--slide-primary); }
```

- `.slide` 是每一页，`.slide-<布局名>` 是使用某个布局的页。
- `.slide-slot-<名字>` 是内置布局里的各个位置。
- `--slide-<名字>` 对应 `themeConfig` 里的同名设置，写在幻灯片里的值优先。
- `--slide-image` 是这一页的 `image`。

公开的幻灯片要用公开的主题，否则访客看到的是内置布局。

</details>
