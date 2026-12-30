# 商标与品牌使用规范 / Trademark & Brand Policy

[English](#english) · 两个版本有出入时，以中文版为准。

## 1. 代码与品牌分离

Myosotis 的源代码依据根目录下的 [MIT License](LICENSE) 开源。

但 **MIT 许可证不授予任何商标或品牌标识的使用权**。以下品牌与美术作品资产受著作权法、商标法等适用法律保护，不包含在 MIT 授权范围内；除另有说明外，归项目作者 dragon-fish 所有：

- 项目名称：`Myosotis`，以及在指代本项目的语境下的 `Myosotis CMS`、`myosotis-cms`、`myocms`、`myo` 等写法
- 官方图形徽标：`public/icon.svg` 与 `docs/brand/` 下的图标与标识，以及它们在仓库其他位置的副本
- 截图中的角色与画作：`docs/images/` 下的图片所展示的角色与画作，版权归 dragon-fish 或对应权利人所有

## 2. 明确允许的使用（避风港规则）

以下使用**无需单独申请**，免费：

1. **保留内置角标与关于页**：在你部署的站点（包括公开页、分享页的页脚，以及后台「关于」页面）中，保留系统内置的 `Powered by Myosotis` 署名角标，前提是：
   - 保持官方 Logo 完整、不变形、不被篡改；
   - 角标链接指向官方仓库 <https://github.com/project-epb/myosotis-cms>，不劫持指向第三方站点；
   - 仅用于客观标明技术驱动来源，不暗示该站点由官方运营、赞助或背书。
2. **纯文字事实描述**：在文档、博客、教程或二次开发项目的说明中，使用纯文字 `Powered by Myosotis` 或 `Based on Myosotis` 客观说明技术来源。
3. **介绍本项目**：在链接、评测、讲解本项目时展示未经修改的官方 Logo。
4. **自己部署时的默认名称与图标**：供自己、家人朋友或所在组织内部使用的实例，可以保留默认的名称和图标，也可以在设置里换成自己的。
5. **复制代码仓库**：fork、镜像或分发代码时，附带仓库里原有的 Logo 与截图文件。仅仅 fork 或提交 PR，不需要改名。

## 3. 明确禁止的行为

未经作者书面许可，不得：

- 将 `Myosotis` 或官方 Logo 用作你自己的产品名、商业发行版、SaaS 服务或组织的主标识；
- 以任何方式冒充作者本人、官方版本、官方托管服务或官方授权合作伙伴，或暗示你的产品、服务由作者开发、运营、赞助或背书；
- 使用易造成混淆的近似名称或修改后的官方 Logo 进行宣传。

## 4. 许可自动撤回

若出现以下任一情形，第 2 节授予的**官方 Logo 与名称避风港许可将自动终止**，你必须立即撤下所有官方 Logo 及可能引起误解的品牌标识：

- 对系统进行了大幅二次开发并作为独立产品对外分发，导致用户体验与官方版本产生实质差异；
- 将项目用于违法违规、灰黑产、欺诈或恶意分发等场景；
- 违反第 3 节，或以其他方式实质性损害 Myosotis 或作者的名誉。

许可撤回后，你仍可依据 MIT 协议继续使用代码，但不得再展示官方 Logo；如仍需注明技术来源，仅可使用不具误导性的纯文字说明（例如「基于 Myosotis 二次开发」），或仅在源代码层面保留 MIT 版权声明。

当你基于本项目发布自己的独立衍生产品，或因本节情形需要去除品牌标识时，需要替换 `public/icon.svg`、`src/server/core/instance.ts` 与 `src/client/instance.ts` 里的默认名称、`index.html` 的 `<title>` 和 README，删除 `docs/brand/`，并把 `src/server/logo.ts` 里内联的字标（显示在公开页和分享页的角标里）换成纯文字。包名、数据库名和代码里的标识符不算品牌标识，可以不改。

## 5. 商业合作与授权联系

如需品牌联合展示、官方背书、商业支持或白标合作，请联系：<xiaoyujundesu@outlook.com>。

---

<a id="english"></a>

# Trademark & Brand Policy

If the two versions differ, the Chinese one above prevails.

## 1. The code and the brand are separate

The source code of Myosotis is open source under the [MIT License](LICENSE).

**The MIT License grants no right to any trademark or brand asset.** The following brand assets and artwork are protected by copyright, trademark and other applicable law and are not covered by the MIT License. Unless stated otherwise, they belong to the author, dragon-fish:

- The project's name: `Myosotis`, and variants such as `Myosotis CMS`, `myosotis-cms`, `myocms` or `myo` when referring to this project
- The official logos: `public/icon.svg`, the files in `docs/brand/`, and copies of them elsewhere in the repository
- The characters and artwork shown in the screenshots in `docs/images/`: all rights reserved by dragon-fish or their respective owners

## 2. What you may do (safe harbor)

The following uses are free and **need no separate permission**:

1. **Keeping the built-in badge and About page**: on a site you deploy, you may keep the built-in `Powered by Myosotis` badge in the footer of public and share pages and on the About page of the admin, provided that:
   - the official logo stays whole, undistorted and unaltered;
   - the badge links to the official repository, <https://github.com/project-epb/myosotis-cms>, and not to a third party;
   - it only states what the site runs on, and does not suggest that the project operates, sponsors or endorses the site.
2. **Plain statements of fact**: saying `Powered by Myosotis` or `Based on Myosotis` in plain text in documentation, articles, tutorials or the description of a derived project.
3. **Writing about the project**: showing the unmodified logo when you link to, review or explain it.
4. **The default name and icon on your own instance**: an instance used by yourself, your family and friends, or within your organisation may keep them, or you can set your own in the settings.
5. **Copying the repository**: forks, mirrors and copies of the code may include the logo and screenshot files that are already in it. Forking the repository or opening a pull request does not require a rename.

## 3. What you may not do

Without the author's written permission, you may not:

- use `Myosotis` or the official logo as the main identity of your own product, commercial distribution, SaaS or organisation;
- pass yourself off in any way as the author, the official version, the official hosted service or an officially authorised partner, or suggest that the author develops, operates, sponsors or endorses your product or service;
- promote anything with a confusingly similar name or an altered version of the logo.

## 4. When the permission ends

**The safe harbor in section 2 ends automatically** in any of the following cases, and you must immediately take down every official logo and any brand element that could mislead:

- you have substantially reworked the system and distribute it as a product of its own, so that using it is materially different from using the official version;
- the project is used for anything unlawful, for fraud, for grey- or black-market activity, or to distribute malware;
- you breach section 3, or otherwise do material harm to the reputation of Myosotis or its author.

You may go on using the code under the MIT License, but may no longer show the official logo. If you still want to say where the technology comes from, use plain text that does not mislead (such as "Based on Myosotis"), or just keep the MIT copyright notice in the source.

When you release a derived product of your own, or have to remove the branding under this section, replace `public/icon.svg`, the default name in `src/server/core/instance.ts` and `src/client/instance.ts`, the `<title>` in `index.html` and the README, remove `docs/brand/`, and replace the inline wordmark in `src/server/logo.ts` (shown in the badge on public and share pages) with plain text. Package names, database names and identifiers in the code are not brand elements and may stay.

## 5. Contact

For co-branding, official endorsement, commercial support or white-label work: <xiaoyujundesu@outlook.com>.
