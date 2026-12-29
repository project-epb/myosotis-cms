# Third-party components

This repository's own code and documentation are licensed under the GNU AGPL
version 3 only (`LICENSE`) with the attribution term (`ATTRIBUTION.md`); a
commercial licence is available from the copyright holder
(`COMMERCIAL-LICENSING.md`). None of that extends to the components below,
which keep their own terms — **a commercial licence to this code is not a
licence to anything on this page.**

## Dependencies

Everything in `package.json` is fetched from the registry rather than vendored,
and each package keeps the licence it publishes under. `bun.lock` is the
authoritative list of what a build resolves.

This matters at deployment: `bun run build` bundles dependency code into the
Worker you deploy. **The Corresponding Source the AGPL asks you for is this
repository plus its lockfile**, which is what lets someone reproduce that
artifact. Some components (code highlighting and diagram rendering) are loaded
in the browser on demand; they are dependencies like any other.

## Vendored data

- **lbpcascade_animeface** (`src/client/face/lbpcascade_animeface.bin`): the face
  detector the admin looks at pictures with. Copyright (C) 2011
  nagadomi@nurs.or.jp, MIT License; converted by `scripts/face-model.ts` from
  <http://anime.udp.jp/data/lbpcascade_animeface.xml>. The file opens with the
  full licence text, so it goes wherever the data goes. `detect.ts` beside it
  applies the cascade the way OpenCV (Apache License 2.0) does; none of its code
  is included.

## Data built from packages

- **Lucide** (`lucide-react`): the drawings of the icons offered for pages and
  workspaces, chosen in `src/client/ui/icons/list.ts`. An icon somebody picks is
  stored as an SVG file with that drawing in it. Copyright (c) Lucide Icons and
  Contributors, ISC License; some drawings derive from Feather, MIT License.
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
