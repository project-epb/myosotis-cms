<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.svg" />
    <img src="docs/brand/wordmark-light.svg" alt="Myosotis" height="80" />
  </picture>
</h1>

**可自托管的类 Notion 知识库，同时也是你的网站和无头 CMS。**

`AI 原生` · `Markdown 优先` · `完整版本历史`

[English](README.md) · 简体中文

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/project-epb/myosotis-cms)

<img src="docs/images/overview-zh.webp" alt="改一处，处处生效：AI 修改了一个属性，数据库、白板、React 组件和公开网站随之同步更新" />

</div>

## 特色

- **页面与数据库**：页面可无限嵌套。数据库本身也是页面，可以添加单选、数字、日期、关联、文件等各类属性，以表格、画廊或看板呈现，支持筛选与排序；任意视图都能嵌入任意页面。
- **用 Markdown 写作**：提示块、折叠块、分栏、选项卡、页面提及、代码高亮和流程图，全部采用纯文本语法，并配有工具栏与实时预览。粘贴或拖入文件即可上传。
- **白板**：自由摆放便签、页面、数据库视图和图片，再用带文字的连线把它们串起来，适合梳理线索、人物关系和计划。白板公开后，访客也能在网站上浏览；支持导入、导出 `.canvas` 文件（[JSON Canvas](https://jsoncanvas.org/)）。
- **幻灯片**：用 Markdown 写，写法与 [Slidev](https://cn.sli.dev) 相同；可以直接放映，带演讲者视图，分享出去也是幻灯片。主题就是普通页面：布局用 Markdown 或 React 写，外观用 CSS 写。
- **React 组件**：页面也可以是一个 React 组件。直接在编辑器里编写 TSX，保存后即可嵌入任意页面，并能读取数据库中的内容；编辑时提供类型提示。
- **完整版本历史**：每次保存都会生成一个版本，可随时对比、回滚。链接指向页面 id，改名也不会断链；每个页面都会列出所有反向链接，还能打开关系图，直观查看它与周边页面的联系。一个页面可以拥有多个 slug，旧地址会自动跳转。
- **无头 CMS**：你的网站可以通过只读接口获取公开页面——既能拿到 Markdown 原文及其引用的全部内容，也能直接拿到渲染好的 HTML。页面权限与 Notion 类似（私人、成员可见、发布到网络），按页面设置并向下继承；不同用途的内容可分别放在各自的工作区中。响应支持 ETag 再验证。
- **AI 原生**：内置 MCP 服务及对应的 HTTP 接口，Agent 可以搜索、阅读页面，并以查找替换的方式进行修改，无需整页重写。通过 Token 做出的修改会在历史记录中单独标注，正在打开该页面的编辑器也会实时同步变化。
- **无需建站也能分享**：公开页面自带一个服务端渲染的站点，任何页面都可以生成私密分享链接。
- **整套带走**：一个页面可以连同全部子页面复制到别的工作区，或导出成 zip，在另一个 Myosotis 里导入。zip 里是一页一个文件的 Markdown 和源码，不用任何工具也能看懂。
- **Cloudflare 免费套餐即可运行**：只需一个 Worker，加上 D1、R2 和一个 Durable Object，所有资源都在你自己的账号里。
- **轻松迁出 Notion**：迁移脚本可以把已发布的页面、数据库、视图和文件一并搬过来。

<table>
  <tr>
    <td colspan="2"><img src="docs/images/home.jpg" alt="工作区首页：封面、提示块与页面链接" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/collection.jpg" alt="以画廊形式展示的角色数据库" /></td>
    <td><img src="docs/images/character.jpg" alt="数据库中的一行：封面、属性与正文" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/world.jpg" alt="页面中的选项卡、引用和折叠块" /></td>
    <td><img src="docs/images/public.jpg" alt="同一工作区的公开站点" /></td>
  </tr>
</table>

## 部署

点击上方的 **Deploy to Cloudflare** 按钮，部署完成后打开你的新站点并创建账号，就大功告成了。手动部署、绑定域名及后续更新，请参阅 [docs/deployment.md](docs/deployment.md)。

你也可以把部署交给编程 Agent，复制下面这段提示即可：

```text
请把 Myosotis（https://github.com/project-epb/myosotis-cms）部署到我的 Cloudflare 账号。
按照该仓库 docs/deployment.md 中「By hand」一节操作：克隆仓库，用 Bun 安装依赖，
创建 D1 数据库和 R2 存储桶，将数据库 id 填入 wrangler.jsonc，并把 BETTER_AUTH_SECRET
设为一个新生成的、不少于 32 个字符的随机字符串，然后运行 `bun run deploy`。
在执行 `wrangler login` 之前，以及进行任何可能影响我账号中其他 Worker 的操作之前，请先征得我的同意。
部署完成后，请告诉我站点网址，并提醒我立即打开它创建账号。
```

## 文档

- [部署](docs/deployment.md) · [配置](docs/configuration.md) · [本地开发](docs/development.md)
- [API、Token 与 MCP](docs/api.md)
- [从 Notion 迁移](docs/notion-migration.md)
- [从 WordPress 迁移](docs/wordpress-migration.md)
- 语法说明：[正文](docs/syntax/markdown.md)、[白板](docs/syntax/canvas.md)、[幻灯片](docs/syntax/slides.md)、[样式页](docs/syntax/css.md)、[React 组件](docs/syntax/tsx.md)
- [Logo 与品牌素材](docs/brand/README.md)

文档目前仅提供英文版；正文语法和界面为中文。

## 项目背景

我写小说，需要一个地方存放设定集。这些年来，它一直在搬家。

最早它住在 Wikia 上，后来 Wikia 改名成了 Fandom。把网站建在别人的地盘上，总归不太痛快，于是我租了台服务器，自己部署了 MediaWiki。地盘倒是自己的了，可 wikitext 写起来实在难受。

后来我发现了 Notion，简直像发现了新大陆：它的数据库比 Semantic MediaWiki 好用太多，于是又搬了一次家。可住久了，毛病也渐渐显露出来：资料不在自己手里，拿它当无头 CMS 给网站供稿也相当别扭。到了 2026 年，免费版又加上了存储和区块数量的限制，我终于忍无可忍，决定自己动手写一个。

Myosotis 就这样诞生了：MediaWiki 的版本历史与编辑习惯，Obsidian 的纯文本与双向链接，Notion 的数据库，AFFiNE 的白板——全都汇聚在一个由自己做主的地方。如今，[epb.wiki](https://www.epb.wiki) 的整个设定集都由它驱动。

正因为它脱胎于一部小说的设定集，功能上有着明显的侧重：擅长处理相互链接的页面、结构化的人物与地点档案、版本历史，以及为网站供稿；但不打算成为团队协作办公套件。目前仅支持单一所有者账号，界面为中文。如果你需要尚未提供的功能，欢迎提交 issue 和 PR。

## 不想自己部署？

我们正在考虑推出托管版。如果你有兴趣，欢迎到 [Discussions](https://github.com/project-epb/myosotis-cms/discussions) 告诉我们你打算用它来做什么，以及你心目中合理的价格。这只是一项自愿参与的意向调查。

## 开源协议与君子协定

本项目代码采用 [MIT License](LICENSE) 开源，你可以自由使用、修改、分发或用于商业项目；品牌名称与官方 Logo 的使用请参阅 [TRADEMARK.md](TRADEMARK.md)。

在法律条款之外，作者有几个小小的**君子协定**，拜托各位自觉遵守：

1. **请自觉保留角标**：MIT 法律上不拦着你删代码，但作为独立开发者，希望你在公开页、分享页的页脚和后台「关于」页里自觉保留 `Powered by Myosotis`。只要没有大幅魔改或冒充官方，[TRADEMARK.md](TRADEMARK.md) 已经为你开了避风港许可，放心留着就行。
2. **别冒充官方，魔改请自负其责**：欢迎拿去随便改，但如果你魔改了一通，请换上自己的项目名和图标、标明「基于 Myosotis 二次开发」，别拿着官方 Logo 替魔改版背书，更别出了问题坏我名声。
3. **欢迎来谈钱与合作**：我愿意相信，如果这个项目真帮到了你或你的团队，你会愿意来请我喝杯咖啡、赞助支持，或者联系我聊商业合作 / 定制支持 / 白标祝福（<xiaoyujundesu@outlook.com>）。
4. **关于后台彩蛋**：作者本人有点怪癖，搞不好会在后台藏点纯本地、无外联、绝对不影响前台展示和业务数据的无伤大雅小彩蛋。真藏了的话，会同时给严肃部署场景准备一个一键关闭的开关。

截图（`docs/images/`）中的角色与画作不在 MIT 范围内，版权归 dragon-fish 或对应权利人所有。
