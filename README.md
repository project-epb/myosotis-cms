<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.svg" />
    <img src="docs/brand/wordmark-light.svg" alt="Myosotis" height="80" />
  </picture>
</h1>

**A self-hosted, Notion-like knowledge base that doubles as your website and headless CMS.**

`AI-native` · `Markdown-first` · `Fully versioned`

English · [简体中文](README.zh-CN.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/project-epb/myosotis-cms)

<img src="docs/images/overview-en.webp" alt="Change it once, it changes everywhere: one property edited by an AI shows up in a database, a whiteboard, a React component and the public website" />

</div>

## Features

- **Pages and databases.** Nest pages as deep as you like. A database is a page too: give it properties (select, number, date, relation, files…) and show it as a table, a gallery or a board, with filters and sorts. Embed any view in any page.
- **Markdown-first.** Callouts, toggles, columns, tabs, page mentions, code highlighting and diagrams, all in plain text with a toolbar and live preview. Paste or drop files to upload them.
- **Canvases.** Arrange notes, pages, database views and images freely and connect them with labelled lines: story clues, family trees, plans. Public canvases show on your site. Imports and exports `.canvas` files ([JSON Canvas](https://jsoncanvas.org/)).
- **Slides.** Write a deck in Markdown the way you would for [Slidev](https://sli.dev), present it with a speaker view, and share it as slides. Themes are ordinary pages: layouts in Markdown or React, styles in CSS.
- **React components.** A page can be a React component: write TSX in the editor, save, and embed it in any page. It can read your databases, and the editor has type hints.
- **Fully versioned.** Every save is a revision you can compare and roll back. Links point at page ids, so renaming never breaks them; every page lists what links to it, and a graph shows how a page and those around it are related. Give a page several slugs and the old ones redirect.
- **A headless CMS.** Your website reads published pages through a read-only API: markdown plus everything it references, or rendered HTML. Notion-style page access (private, members, published to the web) is inherited down the tree, workspaces keep unrelated projects apart, and responses revalidate with ETags.
- **AI-native.** An MCP server and a matching HTTP API let agents search, read and edit with find-and-replace instead of rewriting whole pages. Edits made with a token are labelled in the history, and they appear live in any editor that has the page open.
- **Share without a website.** Public pages get a server-rendered site of their own, and any page can have a private share link.
- **Take it with you.** Copy a page with everything below it to another workspace, or export it as a zip and import that into another Myosotis. The zip holds one plain Markdown or source file per page, readable without any tool.
- **Runs on Cloudflare's free plan.** One Worker with D1, R2 and Durable Objects, on your own account.
- **Comes from Notion easily.** A migration script brings over published pages, databases, views and files.

<table>
  <tr>
    <td colspan="2"><img src="docs/images/home.jpg" alt="A workspace home page with a cover, a callout and linked pages" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/collection.jpg" alt="A database shown as a gallery of character cards" /></td>
    <td><img src="docs/images/character.jpg" alt="A database row: cover, properties and body" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/world.jpg" alt="Tabs, quotes and toggles in a page" /></td>
    <td><img src="docs/images/public.jpg" alt="The public site rendering of the same workspace" /></td>
  </tr>
</table>

## Deploy

Click **Deploy to Cloudflare** above, then open your new site and create your account. That is the whole setup. [docs/deployment.md](docs/deployment.md) covers doing it by hand, custom domains and updates.

Or hand it to your coding agent. Copy this:

```text
Deploy Myosotis (https://github.com/project-epb/myosotis-cms) to my Cloudflare account.
Follow the "By hand" section of docs/deployment.md in that repository: clone it,
install with Bun, create the D1 database and R2 bucket, put the database id into
wrangler.jsonc, set BETTER_AUTH_SECRET to a freshly generated random string of
at least 32 characters, and run `bun run deploy`. Ask me before running
`wrangler login` and before anything that would change other Workers on my
account. When it is deployed, tell me the URL and remind me to open it and
create my account right away.
```

## Documentation

- [Deployment](docs/deployment.md) · [Configuration](docs/configuration.md) · [Development](docs/development.md)
- [API, tokens and MCP](docs/api.md)
- [Migrating from Notion](docs/notion-migration.md)
- [Migrating from WordPress](docs/wordpress-migration.md)
- Syntax of [markdown pages](docs/syntax/markdown.md), [canvases](docs/syntax/canvas.md), [slides](docs/syntax/slides.md), [style pages](docs/syntax/css.md) and [React components](docs/syntax/tsx.md) (Chinese for now, like the interface)
- [Logo and brand assets](docs/brand/README.md)

## Background

I write novels, and their setting wiki needs a home. Over the years it has moved a lot.

It started on Wikia, which later became Fandom. Living on someone else's site never felt right, so I rented a server and ran MediaWiki on it. Now the place was mine, but I was miserable writing wikitext.

Then I found Notion, and it was a new world: its databases beat Semantic MediaWiki by a mile. So the wiki moved again. In time the cracks showed. My notes were not in my own hands, and using Notion as a headless CMS for a website was awkward. When the free plan got storage and block limits in 2026, I had had enough and wrote my own.

That is Myosotis: the revision history and editing habits of MediaWiki, the plain text and backlinks of Obsidian, the databases of Notion and the whiteboards of AFFiNE, in a place where I make the rules. Today it runs the whole setting wiki of [epb.wiki](https://www.epb.wiki).

Having grown out of one novel series, it has clear leanings: it is strong at linked pages, structured character and place records, revision history and feeding a website, and it skips what a team office suite needs. There is a single owner account for now, and the interface is in Chinese. If you need something it does not do, issues and pull requests are welcome.

## Would you rather not host it yourself?

We are considering a hosted version. If you would use one, tell us in [Discussions](https://github.com/project-epb/myosotis-cms/discussions): what you would use it for, and what a fair price would be. This is a voluntary interest survey, nothing more.

## License and a gentlemen's agreement

The code is open source under the [MIT License](LICENSE): use it, change it, distribute it, build a business on it. For the name and the official logo, see [TRADEMARK.md](TRADEMARK.md).

Beyond the legal terms, the author has a small **gentlemen's agreement** to ask of you:

1. **Please keep the badge.** MIT won't stop you from deleting it, but as an independent developer I hope you'll choose to keep `Powered by Myosotis` in the footer of public and share pages and on the About page of the admin. As long as you haven't reworked the thing heavily or posed as official, the safe harbor in [TRADEMARK.md](TRADEMARK.md) already covers you, so just leave it there.
2. **Don't pose as official, and own your changes.** Change whatever you like. But if you've reworked it heavily, give it your own name and icon and say it is "based on Myosotis". Don't let the official logo vouch for your version, and don't let my name take the blame when it breaks.
3. **Come and talk money.** I'd like to believe that if this project really helped you or your team, you'll want to buy me a coffee, sponsor it, or talk to me about business, custom work or a white-label blessing (<xiaoyujundesu@outlook.com>).
4. **About easter eggs.** I'm a bit of an oddball and may well hide a harmless one in the admin: purely local, no outside connections, never touching your public pages or your data. If I do, it will come with a switch to turn it off for serious deployments.

The MIT License does not cover the characters and artwork in the screenshots (`docs/images/`): all rights in them are reserved by dragon-fish or their respective owners.
