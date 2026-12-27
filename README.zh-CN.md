<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.svg" />
    <img src="docs/brand/wordmark-light.svg" alt="Myosotis" height="80" />
  </picture>
</h1>

**A self-hosted, Notion-like knowledge base that doubles as your website and headless CMS.**

`AI-native` · `Markdown-first` · `Fully versioned`

[English](README.md) · 简体中文

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/project-epb/myosotis-cms)

<img src="docs/images/overview-zh.webp" alt="改一处，处处生效：AI 改了一个属性，数据库、白板、React 组件和公开的网站都跟着变" />

</div>

## 特色

- **页面与数据库**：页面可以无限嵌套。数据库本身也是页面，可以加属性（单选、数字、日期、关联、文件……），用表格、画廊或看板展示，支持筛选和排序，任何视图都能嵌进任何页面。
- **用 markdown 写作**：提示块、折叠块、分栏、选项卡、页面提及、代码高亮和流程图，都是纯文本写法，配工具栏和实时预览。粘贴或拖入文件即可上传。
- **白板**：自由摆放便签、页面、数据库视图和图片，用带文字的线连起来，适合整理线索、人物关系和计划。可以多人同时编辑，公开后访客在网站上也能看到；支持导入和导出 `.canvas` 文件（[JSON Canvas](https://jsoncanvas.org/)）。
- **React 组件**：页面也可以是一个 React 组件。在编辑器里写 TSX，保存后就能嵌进任何页面，可以读取数据库里的内容，编辑时有类型提示。
- **完整版本历史**：每次保存都是一个版本，可以对比、回滚。链接指向页面 id，改名不会断链，每个页面都列出谁链接了它，还能打开关系图，看清它和周围页面的关系。一个页面可以有多个 slug，旧地址自动跳转。
- **无头 CMS**：你的网站通过只读接口读取公开页面，拿到 markdown 和它引用的一切，或者直接拿渲染好的 HTML。页面权限像 Notion 一样（私人、成员可见、发布到网络）按页面设置并向下继承，不同用途的内容放在各自的工作区里；响应支持 ETag 再验证。
- **AI 原生**：MCP 服务和对应的 HTTP 接口，让 Agent 搜索、阅读，并用查找替换的方式修改页面，不必整页重写。通过 Token 的修改在历史里单独标注，打开着该页面的编辑器会实时看到变化。
- **不建网站也能分享**：公开页面自带一个服务端渲染的站点，任何页面都能生成私密分享链接。
- **Cloudflare 免费套餐就能跑**：一个 Worker 加 D1、R2 和一个 Durable Object，全部在你自己的账号里。
- **从 Notion 搬家很方便**：迁移脚本能搬来已发布的页面、数据库、视图和文件。

<table>
  <tr>
    <td colspan="2"><img src="docs/images/home.jpg" alt="工作区首页：封面、提示块与页面链接" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/collection.jpg" alt="以画廊展示的角色数据库" /></td>
    <td><img src="docs/images/character.jpg" alt="数据库里的一行：封面、属性与正文" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/world.jpg" alt="页面里的选项卡、引用和折叠块" /></td>
    <td><img src="docs/images/public.jpg" alt="同一工作区的公开站点" /></td>
  </tr>
</table>

## 部署

点上面的 **Deploy to Cloudflare**，部署完打开你的新站点、创建账号，就完成了。手动部署、绑定域名和更新见 [docs/deployment.md](docs/deployment.md)。

也可以交给你的编程 Agent，复制下面这段：

```text
把 Myosotis（https://github.com/project-epb/myosotis-cms）部署到我的 Cloudflare 账号。
按该仓库 docs/deployment.md 的「By hand」一节操作：克隆仓库，用 Bun 安装依赖，
创建 D1 数据库和 R2 存储桶，把数据库 id 填进 wrangler.jsonc，把 BETTER_AUTH_SECRET
设为新生成的、至少 32 个字符的随机字符串，然后运行 `bun run deploy`。
执行 `wrangler login` 之前，以及做任何会影响我账号里其他 Worker 的操作之前，先问我。
部署完成后告诉我网址，并提醒我立刻打开它创建账号。
```

## 文档

- [部署](docs/deployment.md) · [配置](docs/configuration.md) · [本地开发](docs/development.md)
- [API、Token 与 MCP](docs/api.md)
- [从 Notion 迁移](docs/notion-migration.md)
- [从 WordPress 迁移](docs/wordpress-migration.md)
- 写法说明：[正文](docs/syntax/markdown.md)、[白板](docs/syntax/canvas.md)、[样式页](docs/syntax/css.md)、[React 组件](docs/syntax/tsx.md)
- [Logo 与品牌素材](docs/brand/README.md)

文档目前是英文，正文语法和界面是中文。

## 项目背景

我写小说，需要一个地方放设定集，这些年它一直在搬家。

最早在 Wikia 上，后来 Wikia 改名叫 Fandom。网站搭在别人的地盘上，总归不痛快，我就租了台服务器，自己部署了 MediaWiki。地盘是自己的了，wikitext 又写得我难受。

这时我发现了 Notion，简直是新大陆：它的数据库可比 Semantic MediaWiki 好用多了，于是又搬了一次家。住久了，毛病也出来了：资料不在自己手上，拿它当无头 CMS 给网站供稿也很别扭。2026 年免费版又加了存储和区块上限，我彻底受不了了，决定自己写一个。

Myosotis 就是这么来的：MediaWiki 的版本历史和编辑习惯，Obsidian 的纯文本和双向链接，Notion 的数据库，AFFiNE 的白板，放在一个自己说了算的地方。现在，[epb.wiki](https://www.epb.wiki) 的整个设定集都由它驱动。

因为是从一部小说的设定集长出来的，它的功能有明显的侧重：擅长互相链接的页面、结构化的人物与地点档案、版本历史，以及给网站供稿；不做团队办公套件那一类功能。目前只有一个所有者账号，界面是中文。如果你需要它还没有的功能，欢迎提 issue 和 PR。

## 不想自己部署？

我们在考虑提供托管版。如果你会用，欢迎到 [Discussions](https://github.com/project-epb/myosotis-cms/discussions) 告诉我们你打算用它做什么，以及你觉得合理的价格。这只是自愿参与的意向调查。

## 许可证

[GNU AGPL v3.0](LICENSE)，附加一条：保留设置里「关于」中「Powered by Myosotis」这一行（[ATTRIBUTION.md](ATTRIBUTION.md)）。自己用、团队用、公司内部用，都没有其他要求。闭源的公开服务和白标需要商业授权，见 [COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md)。

名称和 [logo](docs/brand/README.md) 不在这份许可里：介绍、链接 Myosotis 时可以直接用，但你自己的 fork 请换成自己的名字和图标（[TRADEMARKS.md](TRADEMARKS.md)）。

截图（`docs/images/`）里的角色和画作也不在这份许可里，版权归 dragon-fish 所有。
