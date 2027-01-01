# API

Two interfaces, one permission model.

| Interface | Role | Used by | Path |
| --- | --- | --- | --- |
| CMS (read only) | **Publishing**: content as readers may have it | Websites | `GET /api/cms/*` |
| Operations | **Maintenance**: content as it is stored, to read, change and write back | Agents over MCP; scripts, and agents too, over HTTP | `/mcp`, `POST /api/v1/<operation>` |

MCP and `/api/v1` are the same operations over two protocols. MCP is for agents only; `/api/v1` is plain HTTP with
JSON, for anything that can send a request. It is RPC, not REST: every operation, reading ones too, is a `POST` to its
own name with all parameters in the body.

The two answer the same page differently on purpose. The CMS leaves out what is not meant for readers, whatever
token asks: internal properties, the speaker's notes of slides and slides marked `hide`. `/api/v1` and MCP return
the source whole, since a part left out would be lost when the page is written back. To show content, read the CMS;
to change it, use the operations.

Addresses under `/api` that this page does not name belong to the admin app. They change without notice: do not build
on them.

## Workspaces, access and tokens

A workspace holds a set of top-level pages with everything under them, its own
files, API tokens and public site. Its people are owners, members or guests.

Page access works like Notion. Each page has a member default access (`none`,
`view`, `edit` or `full`) and a public switch ("publish to the web"); both are
inherited from the parent unless set, and top-level pages start private. People
may also be granted access to a page and its subtree, and whoever creates a page
has full access to it and everything below it. Someone's access to a page is the
highest of these that applies to them; owners and members get the member default,
guests only what is granted to them. `view` reads, `edit` changes bodies and
property values, adds child pages, adds select options and edits views; `full`
also changes access, moves, trashes and edits collection properties.

Everyone creates their own tokens under **Settings → Account**. A token acts for
the person who made it, with a level and a scope: every workspace they belong to
(one token, one MCP configuration for all of them), some of those workspaces, or
one page and its subtree. With listed workspaces, each can have a level of its own:
edit one, only read another. Name, level and scope can be edited later without
changing the secret; rotating replaces the secret and the old one stops working
immediately:

| Level | Acts as |
| --- | --- |
| `public` | an anonymous reader: public pages, read only |
| `view` | a member of each workspace who may read |
| `edit` | a member who may also change pages members may edit |
| `full` | the person who created it, with all of their access |

A token connected to a page gets its creator's access inside that subtree, as
sharing the page with it would. A token never exceeds the person who created it:
if they leave a workspace or lose access, so does the token. Outside its scope it
reads like an anonymous visitor in the CMS and reaches nothing over MCP and
`/api/v1`. Send it as `Authorization: Bearer <token>`.

## While the instance is read-only

During [maintenance](deployment.md#read-only-for-maintenance) every read works as usual: the CMS,
files, and the operations that only read. Writes answer 503, and nothing of them is carried out:

```json
{ "error": "网站暂时只读：正在迁移数据。可以浏览，不能编辑。这次操作没有生效。", "code": "read_only", "reason": "正在迁移数据" }
```

`reason` is empty when none was given. Over MCP, tools that write return an error saying the same.
Do not retry in a loop: wait until editing is back. Every `/api` response carries the header
`x-myo-read-only` meanwhile, with the reason URI-encoded, or `-` without one.

API tokens keep working for reading. OAuth access tokens do until they expire: the token endpoint
answers 503 `temporarily_unavailable`, and the refresh token stays valid for afterwards. New
authorizations and sign-ins through this instance have to wait.

## CMS

Without a token, the CMS serves public pages only and allows 60 requests a minute
per IP. With a token, it serves what the token may read in the requested
workspace, without a limit. `:workspace` is a workspace's id or its alias. Links to pages of another
workspace come back as missing.

| Endpoint | Returns |
| --- | --- |
| `pages/:id` | A page: title, slugs, icon, cover, description, `kind`, `contentModel`, `createdAt` and `updatedAt` (milliseconds), properties, `ancestors` (for breadcrumbs), its first 100 children with `childrenTotal`, backlinks, the markdown body and `refs` |
| `pages/:id/children?limit=&offset=` | A page's children in sort order, with `total` |
| `collections/:id?view=<view id>&limit=&offset=` | A collection's properties and rows, with `total`; with `view`, that view's filters, sorts and columns. Rows carry `createdAt`, `updatedAt` (milliseconds) and `images`, the number of different pictures in the body; a view showing these lists them in `columns` as `created`, `updated` and `images` |
| `spaces/:workspace/slugs/:slug` | The page a slug points to, and whether it is an alias to redirect |
| `spaces/:workspace/search?q=&limit=&offset=` | Search inside one workspace; `total` counts every match the reader may see (`limit` 1–50, default 20). `snippet` is plain text: mentioned pages by title (`未知页面` when the reader may not see them), images as `[图片：alt]` |
| `spaces/:workspace/pages?limit=&offset=` | The readable pages of a workspace (or the token's connected page's subtree), oldest first, with `total`; `parentId` rebuilds the tree |
| `/files/:id?w=320\|800\|1600` | A file; with `w`, a thumbnail that wide, webp or JPEG (the original when it is narrower, or cannot be resized). An extension after the id (`/files/<id>.png`) is ignored. Without `w`, one `Range` is answered with 206. Any origin may read it. A thumbnail may be made again at the same address: it is cached for a day and has an `ETag`; the file itself never changes |
| `/files/:id?poster=1` | The cover of a video, webp or JPEG, 480 pixels on the shorter side at most; 404 while it has none. `?w=` with one of the three widths gives a video's cover too |

The body comes as markdown. `refs` describes everything it points at: mentioned
pages (with title, slug and icon, or flagged hidden when the reader may not see
them), files (with URL, type, size and image dimensions) and embedded views.
A body names a file as `upload:<id>` or `upload:<id>.<ext>`: the extension only tells what the file is and may be missing or
wrong, so drop it before looking the id up. The address of an icon may end in
`#xywh=percent:<x>,<y>,<w>,<h>` ([Media Fragments](https://www.w3.org/TR/media-frags/#naming-space)): the square part of the picture
chosen as the icon, in percent of its width and height. Browsers ignore it and show the whole picture; crop it yourself to
show the part, and put `?w=` before the `#`. Render it your own way, or add `?html=1` for sanitized HTML or `?ast=1` for the
syntax tree.

`html` and `ast` come with embedded pages (`::include`, inline `:include`)
already expanded for the reader: templates are spliced in as ordinary nodes, with
`:param` (what the include passes) and `:prop` (the page's own properties) filled in. An
embedded React component page stays a `containerDirective` named `component`
(a `textDirective` when inline), with attributes `id` and `props` (JSON) and the
passed content as its children; in `html` it is a `div[data-myo-component]`
(`span` when inline) showing that content until a component runtime mounts it (see
[Components on your site](#components-on-your-site)). Add `&expand=0` for the body as written.

Style pages in effect come as `styles`, a list of `{ id, css, scoped, via }`, later ones winning
(absent without any): `via` is `inherited` (set on an ancestor), `page` (set on this page) or
`include` (named in the body). `scoped` is ready for a `<style>`: it applies only inside elements
that name the style page's id in `data-myo-css` (space-separated), so list the ids on the element
holding the body. It is missing when the sheet has a syntax error. `css` is the sheet as written; in `scoped`
`url(upload:<id>)` is already the file's full address.

`contentModel` is `markdown`,
`css` for a style page, or `tsx` for a React component page, whose `markdown` is then its latest source,
reviewed or not: run component code only as the instance serves it to its own
component runtime.

For a canvas page `contentModel` is `canvas`, and `markdown` is a `json` code block holding a standard
[JSON Canvas](https://jsoncanvas.org/spec/1.0/) document (`.canvas`), which you can draw your own way;
`html` shows it as a code block too, and with `?ast=1` its text is `ast.children[0].value`. A `file` node names
content of the instance as `page:<id>`, `view:<id>` or `upload:<id>` (with an extension or not, as in bodies): look the id up in `refs`, which says what the
reader may see, for cards as for the pages mentioned inside notes. A note's `text` is markdown.

For a slides page `contentModel` is `slides`, and `slides` lists what the show has: each slide's `layout`, its
`settings` and its `html`. `html` holds the whole deck. `markdown` is the source without the speaker's notes and
the slides marked `hide`: this API is for readers. `read_page` over [HTTP or MCP](#http-operations-and-mcp) returns all of it.

The title you render should be the page's only `<h1>`. A body that uses `#`
headings comes out one level down (`#` as `<h2>`, `##` as `<h3>`, `#####` and
`######` both as `<h6>`); a body whose top heading is `##` or below comes out as
written. Each heading carries its written level as a class, `md-h1` to `md-h6`:
style by that, not by the tag. Do the same if you render the markdown yourself.

Image files in `refs` carry their `mime`, `width` and `height`. Thumbnails come
only in those three widths, and a thumbnail no smaller than the original is the
original itself: use the original's URL for it, so one image keeps one URL, and
describe it in a `srcset` by the original's width. SVG and GIF are never resized.
The `?html=1` output already does this.

A video with a cover carries `poster`, the cover's address, and the `width` and `height` it is shown at. The `<video>` in
`?html=1` then has all three; give it `height: auto` if your CSS limits its width. One uploaded without a cover gets it
some time after a member opens the admin on a computer. So do pictures over 20 MB their thumbnails: until then `?w=` answers
with the original.

A picture may be followed by its size and position, `{width=40% align=right}`, and pictures may stand in a `:::gallery`
([syntax](syntax/markdown.md)). In `ast` these are the `image` node's `attributes` and a `containerDirective` named `gallery`;
a `leafDirective` named `clear` ends the text beside a picture. In `html` they are classes and custom properties, laid
out by CSS alone: use a copy of [`src/shared/images.css`](../src/shared/images.css), after your own rules for `img`. Let the
element holding the body, and boxes inside it that may hold a picture, contain floats (`display: flow-root`).
`mode=slideshow` and `mode=strip` scroll sideways; buttons are yours to add, as
[`src/shared/widgets.ts`](../src/shared/widgets.ts) does, with the class names the stylesheet knows. A gallery's captions repeat
the pictures' `alt` and are hidden from screen readers.

Image files in `refs` also carry `face` once the admin has looked for one: the largest drawn face, or the one
a member framed by hand, as `[x, y, w, h]`, shares of the width and height the picture is shown with (turned by its
EXIF orientation), or `[]` when there is none. Use it to keep the face in view where you crop a picture; a cover whose
`coverPosition` is not 0.5 was placed by hand, which should win.

A gallery view's `cover` says where its cards take their picture from. `{ "from": "page" }` means a row's `cover`, or its
`bodyImage` when it has none; `{ "from": "body" }` always means `bodyImage`.
`bodyImage` is the first uploaded picture in the body that is neither tiny nor a long strip, or without one the cover of the
first video that has a cover. It is always the address of an image.

Lists come a slice at a time: `limit` (1–500, default 100) and `offset` page
`collections`, `pages` and `children`, and each answer carries `total`. Page through
until `offset` reaches `total`.

Responses carry an `ETag`. Revalidate with `If-None-Match` and an unchanged
answer costs a `304`.

### Components on your site

React component pages run on any site through the instance's own runtime. Give each component element
`data-myo-component` (the page id) and `data-props` (the JSON as it came), with the passed content
inside; `?html=1` already does. Then:

```html
<!-- In <head>, before any module script: packages from esm.sh share the runtime's React. -->
<script type="importmap">{ "imports": {
  "react": "https://cms.example.com/myo-components/react.js",
  "react/jsx-runtime": "https://cms.example.com/myo-components/jsx-runtime.js",
  "react-dom": "https://cms.example.com/myo-components/react-dom.js",
  "react-dom/client": "https://cms.example.com/myo-components/react-dom-client.js"
} }</script>

<script type="module">
  // What components read from myo:context. Update it when a client-side router changes the page.
  globalThis.__myo = {
    site: { name: 'My site', url: location.origin },
    page: { id: '<page id>' },
    pageHref: '/wiki/', // links from components go to this plus a page id
  }
  const { mountAll, unmountAll } = await import('https://cms.example.com/myo-components/runtime.js')
  mountAll(document.querySelector('article'))
</script>
```

With the id alone, a component that asks for the page being read (`useViewingPage()`) fetches it. To save
that request, give the whole page: `id`, `title`, `slug`, `icon`, `cover`, `description`, `kind`,
`contentModel`, `createdAt`, `updatedAt` and `properties` from `pages/:id`, leaving out properties that
are `null`, `''` or `[]`.

Tailwind classes in components work without any setup, whether or not your site uses Tailwind, and
apply only inside the components. They are not in a cascade layer, so of your own styles that match an
element in a component, the more specific ones win. What to know on your side:

- Theme colours (`bg-surface`, `text-ink`) use your `--myo-*` variables, or the instance's own colours
  where you define none. Those follow `color-scheme`, so set it on the page.
- `dark:` follows the system. If your site has a theme switch, set `data-theme="dark"` or
  `data-theme="light"` on `<html>` and it follows that.
- No reset is included. Without one of your own (`box-sizing: border-box`, plain buttons), components
  look a little different from the instance's pages.

Call `unmountAll(element)` before replacing the content of a mounted element. Components read as an
anonymous visitor, so component pages, the pages they import and the collections they query must be
public. Keep your token on the server. These reads are cached until something in the workspace changes and allow 300
requests a minute per IP, apart from the CMS's own limit.

## HTTP operations and MCP

`GET /api/v1` lists every operation with its JSON Schema, and
`/api/v1/openapi.json` is the OpenAPI document. `/api/v1/docs` is a console over it
(Swagger UI): paste a token under **Authorize** and run operations in the browser. They run against the real data of
the instance; use a read-only token to look around safely. MCP exposes the same operations as
tools: `search`, `list_children`, `read_page`, `preview_page`, `create_pages`, `update_pages`,
`query_collection`, `create_collection`, `add_properties`, `update_property`,
`remove_property`, `update_view`, `remove_view`, `move_pages`, `trash_pages`,
`read_syntax`, `search_files`, `create_uploads`, `list_workspaces` and
`update_workspace`.

Operations with a plural name take a list; for a single item, pass a list of one.
`update_pages`, `move_pages` and `trash_pages` take up to 40 pages a call,
`create_pages` 25 and `create_uploads` 10 files. Each item succeeds or fails on
its own: the answer is `{ "results": [...] }` in the order given, each with `ok`
and, when it failed, `error`. The call answers with an error status only when
every item failed. `add_properties` is the exception: all are added or none.

`trash_pages` answers each page with `trashed`, the ids now in the trash, and
`discarded`. A page never touched since it was created is deleted for good instead:
`discarded` is true and `trashed` is empty.

Operations on a page find the workspace from the page, since page ids are unique
across workspaces. Those without one (`search`, `search_files`, `create_uploads`,
`list_children` and `create_pages` at the top level, `move_pages` to the top level,
the import operations) take an optional `workspace`, an id or alias. Without it a token uses
the only workspace it reaches, and must name one when it reaches several (the
error lists them); a workspace outside its scope is refused. `list_workspaces` shows the workspaces a token
reaches with the owner's role and the token's level (`access`) in each; `update_workspace` changes a workspace's
name, icon and alias, with a `full` token of its owner not connected to a page.

`/api/v1` also has `import_check`, `import_pages` and `import_finish`, which run the
admin's import (they are not MCP tools): they need a `full` token of a workspace
owner or member, not connected to a page. `scripts/notion/upload.ts` uses them
([Migrating from Notion](notion-migration.md)). A component page (`sys.contentModel` `tsx`) imported this way
waits for a review before it runs, whatever the instance's TSX mode.

Files belong to workspaces: `search_files` finds one workspace's files,
and adding one needs an `edit` or `full` token of an owner or member. The same
bytes uploaded in two workspaces are stored once.
For each file `create_uploads` takes either a `url` (http(s), downloaded by the server, or a
`data:` URL) or a file's `name`, `mime`, `size` and `sha256`. With a `url`, `referer` is sent as the
`Referer` header, for image hosts that answer 403 without it. Content that is
already stored comes back at once; otherwise it returns a signed link, valid for
10 minutes and only for those exact bytes:

```sh
curl -T photo.jpg "https://your-instance/api/uploads/<ticket>"
```

Both return the file with its `ref` (`upload:<id>.<ext>`) to write into a page. The extension is for whoever reads the page;
references without it are the same.

Unless the workspace is set to keep originals, JPEG, PNG, WebP, HEIC, AVIF, MP4 and MOV files are stored without what
tells where, when, with what or by whom they were taken. Picture and sound are untouched, and so is what they need to
work: colour profile, orientation, HDR gain maps, motion photo videos, depth. The stored `size` and hash then differ
from what you sent; the `sha256` you give is still that of your own bytes.

```sh
curl -X POST https://your-instance/api/v1/search \
  -H "Authorization: Bearer <token>" -d '{"query":"…"}'

claude mcp add --transport http --scope user myo-cms https://your-instance/mcp \
  --header "Authorization: Bearer <token>"
```

MCP is streamable HTTP with a bearer header, so any client that accepts a URL
and headers works. After creating a token, Settings shows the snippet for
Claude Code, Codex, Cursor or OpenCode.

Clients that support MCP authorization (claude.ai connectors, Claude Code) need
no token: add `https://your-instance/mcp` and they register themselves, open the
sign-in page, and ask for the `content` scope. The consent page picks the level
and scope, as for a token; Settings → Account → Connected apps changes or revokes
it, which takes effect on the next request. `/api/v1` accepts the same access
tokens.

## Signing in with this instance (OIDC)

The instance is an OpenID Connect provider for your own sites: create an app
under Settings → Apps (name and callback URLs) to get a client id and secret,
then use the authorization code flow with PKCE. Discovery is at
`https://your-instance/api/auth/.well-known/openid-configuration`. With
`openid profile email` the app learns who signed in and nothing else; asking for
`content` as well gives its access tokens a level and scope chosen on the consent page.

`read_page` returns a page's admin address (`url`, `/p/<id>`) and, when it is
public, its address on the workspace's site (`public_url`); `create_pages` and
`create_collection` return `url`.

`read_page` and `query_collection` take a page id, or one of its slugs together with
`workspace` (id or alias). A token reaching only one workspace may leave `workspace` out;
otherwise the error lists the workspaces that have a page at that slug. Both return
the page's `id` and its `workspace` (`id`, `name`, `alias`).

Collections are edited by property and view names. `read_page` on a collection
returns its property definitions and views. `create_collection` needs a `full`
token and edit access to the parent. `add_properties`, `update_property` and
`remove_property` need full access to the collection. `update_view` and
`remove_view` need edit access. A view is a `table`, a `gallery` or a `board`;
a board's columns are the options of the select property named in `group_by`.
The first view is the default one, shown to people opening the collection for the first time;
`position` in `update_view` moves a view (0 is first).

The `filters` of `query_collection` and `update_view` all have to hold. With `is`, `is_not` and
`contains`, `value` may be a list of up to 100: `is` and `contains` match any of the values,
`is_not` none of them. `{ "property": "Status", "op": "is", "value": ["Draft", "Review"] }`
finds both. An empty list does nothing.

Besides properties, `title` and `images` (the number of different pictures in the body, compared like a
number) can be filtered and sorted by, `created` and `updated` sorted by. `columns` in `update_view` takes
`created`, `updated` and `images`. A property that shares one of these names is out of reach for filters and sorts;
in `columns` the property is meant.

Changing a property's type converts members'
values as the admin's property menu does, a batch per call starting with the call
that changes the type; while the answer's `remaining` is above 0, call again with
the same `type`. Another change of type waits until it is 0.

To change many members, read them with `query_collection`: each row carries the
`base` that `update_pages` needs for everything but the body. A page that changed
meanwhile fails with its current values and a new `base` to retry with. A files
property takes file ids, with or without the `upload:` prefix and an extension.

`update_pages` edits by exact find-and-replace, so an agent does not have to
rewrite a whole page to change a line. A canvas page (`content_model` `canvas` in
`create_pages`) has one JSON object per line, so cards and lines are changed the same way; a whole
canvas body is checked and refused with the line number when an item is not valid. Changes made through a token appear in the
page history as "AI · token name", and editors with the page open see them
straight away.

On an instance built with [type errors for agents](deployment.md#type-errors-for-agents), `create_pages` and
`update_pages` add `type_errors` to the result of each React component page whose source they wrote: a list of
messages with line numbers, empty when nothing is wrong, or a sentence saying why it was not checked. The page
is saved in every case.

`recent_changes` lists what changed in a workspace, and `page_history` a page's
versions: what each one changed, or what has changed since. Times are given with a
time zone. Both only read; to bring text back, write it with `update_pages`.

Each content model has a reference in [docs/syntax](syntax/): [markdown](syntax/markdown.md),
[canvas](syntax/canvas.md), [slides](syntax/slides.md), [css](syntax/css.md) and [tsx](syntax/tsx.md). Agents read one with
`read_syntax` (`topics`, markdown when left out), as the MCP resource `myo://docs/syntax` or
`myo://docs/syntax/<topic>`, or at `/api/docs/syntax/<topic>`.
