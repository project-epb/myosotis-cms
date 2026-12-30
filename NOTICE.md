# Third-party components

This repository's own code and documentation are under the Myosotis License
(`LICENSE`). It does not extend to the components below, which keep their own
terms; neither does an agreement to remove the attribution
(`COMMERCIAL-LICENSING.md`).

## Dependencies

Everything in `package.json` is fetched from the registry rather than vendored,
and each package keeps the licence it publishes under. `bun.lock` is the
authoritative list of what a build resolves.

This matters at deployment: `bun run build` bundles dependency code into the
Worker you deploy, so those packages' notices apply to a build you pass on. Some
components (code highlighting and diagram rendering) are loaded in the browser on
demand; they are dependencies like any other.

## Vendored data

- **lbpcascade_animeface** (`src/client/face/lbpcascade_animeface.bin`): the face
  detector the admin looks at pictures with. Copyright (C) 2011
  nagadomi@nurs.or.jp, MIT License; converted by `scripts/face-model.ts` from
  <http://anime.udp.jp/data/lbpcascade_animeface.xml>. The file opens with the
  full licence text, so it goes wherever the data goes. `detect.ts` beside it
  applies the cascade the way OpenCV (Apache License 2.0) does; none of its code
  is included.

## Data built from packages

- **Phosphor Icons** (`@phosphor-icons/core`): the drawings of the icons offered for pages and
  workspaces, chosen in `src/client/ui/icons/list.ts`. An icon somebody picks is
  stored as an SVG file with that drawing in it. Copyright (c) 2023 Phosphor
  Icons, MIT License.
- **Emojibase** (`emojibase-data`): the names, keywords and groups of emoji, in
  `myo-emoji/` of a build. Copyright (c) 2017-2019 Miles Johnson, MIT License.
- **Fluent Emoji** (`@iconify-json/fluent-emoji-flat`): the drawings in
  `myo-emoji/fluent/` of a build, for workspaces that choose this style.
  Copyright (c) Microsoft Corporation, MIT License,
  <https://github.com/microsoft/fluentui-emoji>.
- **Twemoji** (`@iconify-json/twemoji`): the drawings in `myo-emoji/twemoji/` of
  a build, for workspaces that choose this style. Copyright Twitter, Inc and
  other contributors, licensed under CC BY 4.0
  (<https://creativecommons.org/licenses/by/4.0/>),
  <https://github.com/jdecked/twemoji>. The files are as Iconify optimised them.

## Services and names

- **Cloudflare.** Myosotis runs on Cloudflare Workers, D1, R2 and Durable
  Objects under your own agreement with Cloudflare. Nothing here grants access
  to any of it.
- **Notion and MediaWiki** are named in this repository to describe what Myosotis
  cms borrows ideas from and what the migration script reads. The Notion
  migration uses Notion's public page data under Notion's terms; you are
  responsible for having the right to import what you import.
- These names are their owners' trademarks, used descriptively. This project is
  not affiliated with or endorsed by any of them.
