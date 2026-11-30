# API

Three ways in, one permission model.

| Interface | For | Path |
| --- | --- | --- |
| CMS (read only) | Websites rendering your content | `GET /api/cms/*` |
| HTTP operations | Scripts, `curl` | `POST /api/v1/<operation>` |
| MCP | Claude Code and other agents | `/mcp` |

## Tokens and visibility

Create tokens in **Settings**. Each token has a role and may be bound to one
workspace (a top-level page). Name, role and workspace can be edited later
without changing the secret; rotating replaces the secret and the old one stops
working immediately:

| Role | Reads | Writes |
| --- | --- | --- |
| `public_reader` | public pages | — |
| `reader` | workspace and public pages | — |
| `editor` | workspace and public pages | pages set to workspace-editable |
| `admin` | everything, private pages included | everything, structure included |

A token acts on behalf of the account that created it and never exceeds it. Every
page has a visibility — private, workspace, workspace-editable or public —
inherited from its parent unless set. Send the token as
`Authorization: Bearer <token>`.

## CMS

Without a token, the CMS serves public pages only and allows 60 requests a minute
per IP. With a token, it serves what the token's role may read, without a limit.

| Endpoint | Returns |
| --- | --- |
| `pages/:id` | A page: title, slugs, icon, cover, description, properties, `ancestors` (for breadcrumbs), children, backlinks, the markdown body and `refs` |
| `collections/:id?view=<view id>&limit=&offset=` | A collection's properties and rows, with `total`; with `view`, that view's filters, sorts and columns |
| `spaces/:workspace/slugs/:slug` | The page a slug points to, and whether it is an alias to redirect |
| `spaces/:workspace/search?q=&limit=&offset=` | Search inside one workspace; `total` counts every match the reader may see (`limit` 1–50, default 20) |
| `spaces/:workspace/pages?limit=&offset=` | Every readable page in a workspace, in tree order |
| `/files/:id?w=320\|800\|1600` | A file; with `w`, a webp thumbnail that wide (the original when it is narrower, or cannot be resized) |

The body comes as markdown. `refs` describes everything it points at: mentioned
pages (with title, slug and icon, or flagged hidden when the reader may not see
them), files (with URL, type, size and image dimensions) and embedded views.
Render it your own way, or add `?html=1` for sanitized HTML or `?ast=1` for the
syntax tree.

Image files in `refs` carry their `mime`, `width` and `height`. Thumbnails come
only in those three widths, and a thumbnail no smaller than the original is the
original itself: use the original's URL for it, so one image keeps one URL, and
describe it in a `srcset` by the original's width. SVG and GIF are never resized.
The `?html=1` output already does this.

`limit` (1–500) and `offset` page `collections` and `pages`; with `limit`, `pages` also returns
`total`. Without `limit` the whole list comes back.

Responses carry an `ETag`. Revalidate with `If-None-Match` and an unchanged
answer costs a `304`.

## HTTP operations and MCP

`GET /api/v1` lists every operation with its JSON Schema, and
`/api/v1/openapi.json` is the OpenAPI document. MCP exposes the same operations as
tools: `search`, `list_children`, `read_page`, `create_page`, `update_page`,
`query_collection`, `add_property`, `move_page`, `trash_page`, `read_syntax`,
`search_files` and `create_upload`.

Files are shared by all workspaces, so `search_files` and `create_upload` need a
token that is not bound to one; adding files needs `editor` or `admin`.
`create_upload` takes either a `url` (http(s), downloaded by the server, or a
`data:` URL) or a file's `name`, `mime`, `size` and `sha256`. Content that is
already stored comes back at once; otherwise it returns a signed link, valid for
10 minutes and only for those exact bytes:

```sh
curl -T photo.jpg "https://your-instance/api/uploads/<ticket>"
```

Both return the file with its `ref` (`file:<id>`) to write into a page.

```sh
curl -X POST https://your-instance/api/v1/search \
  -H "Authorization: Bearer <token>" -d '{"query":"…"}'

claude mcp add --transport http --scope user sili https://your-instance/mcp \
  --header "Authorization: Bearer <token>"
```

MCP is streamable HTTP with a bearer header, so any client that accepts a URL
and headers works. After creating a token, Settings shows the snippet for
Claude Code, Codex, Cursor or OpenCode.

`update_page` edits by exact find-and-replace, so an agent does not have to
rewrite a whole page to change a line. Changes made through a token appear in the
page history as "AI · token name", and editors with the page open see them
straight away. The markdown dialect is described in
[markdown-syntax.md](markdown-syntax.md), which agents read with `read_syntax` or
as the MCP resource `sili://docs/syntax`.
