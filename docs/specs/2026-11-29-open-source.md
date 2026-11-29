# 开源发布

## Goal
把 SILI cms 作为开源项目公开：陌生人能看懂它是什么、一键或交给 Agent 部署出自己的实例，并按自己的需要命名；同时保留商业授权的空间。

## Scope
- In：许可证与配套文件；README（英文 + 中文）与 `docs/` 下的分篇文档；实例设置（名称、图标、开放注册）；首个账号的创建方式；部署配置可被他人复用；演示截图。
- Out：界面 i18n（以后做）；多用户协作与邀请；托管版（SaaS）。

## Decisions
1. 双许可：GNU AGPL-3.0-only 免费授权给所有人，另可与版权人签商业授权。配套文件沿用 only-chat 的结构：`LICENSE`、`COMMERCIAL-LICENSING.md`、`ATTRIBUTION.md`、`NOTICE.md`、`CONTRIBUTING.md`（贡献者授予可再许可的版权与专利许可）、`TRADEMARKS.md`。没有插件体系，不设插件例外。
   Why：与 only-chat 一致，公开服务要么回馈源码、要么购买商业授权。
2. 附加条款：设置页末尾的「Powered by SILI cms」宣传段必须保留；去掉它（白标）需要商业授权。
3. 对外品牌名写作 **SILI cms**；仓库、包名、命令、域名里的 `sili-cms` 不变。
4. 实例设置（存于数据库，所有者在设置页修改）：
   - 实例名称：替换界面与浏览器标题中的产品名，缺省为 SILI cms。
   - 实例图标：favicon 与登录页 logo，缺省为内置图标。
   - 开放注册：开关，缺省关闭。
   Why：使用者希望界面显示自己的名字，而不是 SILI cms。
5. 首个账号：注册默认关闭；环境变量 `ALLOW_REGISTER=true` 时开放，数据库里没有用户时第一个注册的账号成为所有者，之后在设置里关闭（设置优先于环境变量）。`reset-admin` 脚本保留，用于找回账号。
6. 部署配置：`wrangler.jsonc` 对他人可直接使用（「Deploy to Cloudflare」按钮会为部署者创建 D1、R2 等资源），作者自己的资源 id 与域名照常保留在其中。README 写明 fork 后需要改动的字段。
7. README（英文 `README.md`，中文 `README.zh-CN.md`，互相链接）只含：演示截图、特色介绍、一键部署按钮、「复制给你的 Agent」的部署提示、项目背景（为小说设定集与知识库开发，功能有侧重，欢迎 PR）、许可证摘要。
   - 技术与安装细节放进 `docs/`，每篇一个主题、篇幅短：部署、配置、本地开发、CMS 与 API、从 Notion 迁移、正文语法（已有）。
   - Agent 部署提示只包含部署所需的步骤与链接，不含任何营销或调查内容。
   Why：Agent 替用户执行指令，在其中夹带推广等于借用户的 Agent 向用户推销。
   - README 末尾有一节托管版意向调查：只面向人类读者，明确说明是自愿的意向调查，链接到讨论区。
8. 演示截图用本地生成的演示数据，不用真实的设定集内容。
9. 套餐要求：Workers Free 即可部署（Durable Object 使用 SQLite 存储，免费版可用）；部署文档列出免费额度，并说明用量大时升级 Workers Paid。Rate Limiting 绑定在免费版是否可用以 Cloudflare 文档为准，若需付费则写为硬性要求。
10. 仓库 `project-epb/sili-cms` 改为公开，部署按钮指向它。
11. 现有过时文档随之更新：README 中旧的 `ntn` 导入说明、"已发布"措辞删除或改写。

## Acceptance
- 全新的 Cloudflare 账号通过部署按钮或 `docs/` 的步骤能部署成功，按 `ALLOW_REGISTER` 注册出所有者并登录。
- 设置页改名、换图标后，侧栏、登录页、浏览器标题随之改变；末尾显示宣传段。
- README 与中文版内容一致；`docs/` 下每篇文档单一主题。
- 仓库中没有密钥、个人账号凭据或私人内容。

