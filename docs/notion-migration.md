# Migrating from Notion

There are two sources, imported the same way. Nothing is lost silently: blocks
Myosotis cannot render yet are kept as placeholders, and links to pages outside
the import stay as links to notion.so.

Each import creates new pages by default, with new ids: it never touches pages
that exist, and links inside the import connect to each other. Importing the
same export twice gives two copies. To sync instead, keep Notion's ids (the
checkbox in the admin, `--sync` for the script): pages imported before with
kept ids get a new revision in place, the old content stays in their history,
and the number of pages to update is shown before anything is written.

- **Notion's HTML export** (page menu → Export → HTML, with subpages). Nothing
  needs to be published, and it keeps layout and databases well. Import it in
  the admin, or with a script.
- **The crawler**, which reads pages you have **published to the web**. It also
  carries what the HTML export lacks: views with their filters and sorts, and
  formulas' property types.

## HTML export, in the admin

Open **Settings → Import** (or **Import…** in a page's menu, which preselects
that page), choose where the export goes (a page or the workspace's top level),
and pick the zip. The zip is converted in the browser and a report lists what
could not be mapped before anything is written.

When keeping Notion's ids:

- Pages that exist already stay where they are. Pages of another workspace or
  in the trash stop the import before anything is written.
- An existing collection keeps its properties and views. The export's properties
  are matched to them by name and type, options by name; what does not match is
  added.
- Formulas become a text property named `<name> (formula)` holding the value at
  export time. Buttons are dropped.
- A whole-workspace export lists each database as a link to its CSV instead of a
  table: properties are read from the CSV's header and the rows' pages, and a
  column empty in every row becomes a text property.
- Access, publishing and slugs are not imported: pages inherit from where they go.

## HTML export, by script

```sh
bunx tsx scripts/notion/convert-html.ts <export.zip or unzipped folder> bundle.json
MYO_CMS_EMAIL=you@example.com MYO_CMS_PASSWORD='…' \
  bunx tsx scripts/notion/upload.ts https://your-instance <workspace id> bundle.json [--parent=<page id>] [--sync]
```

The same conversion and import as the admin. Without `--parent` the export goes
to the workspace's top level. Instead of email and password, a `full` API token
of a workspace owner or member, not connected to a page, can do it through
`/api/v1` (no workspace id needed: the token's own):

```sh
MYO_CMS_TOKEN=… bunx tsx scripts/notion/upload.ts https://your-instance bundle.json [--parent=<page id>] [--sync]
```

## Crawler

It runs in three stages, each a script you run on your own machine.

### 1. Crawl

```sh
NODE_USE_ENV_PROXY=1 bunx tsx scripts/notion/crawl.ts ./notion-cache <root page id>...
```

The crawl walks the published pages under each root and caches their data and
attachments in `./notion-cache`. Attachment links from Notion expire within hours,
so files are downloaded as the crawl goes. `NODE_USE_ENV_PROXY=1` makes Node honour
`https_proxy` if you need a proxy to reach Notion.

### 2. Convert

```sh
bunx tsx scripts/notion/convert.ts ./notion-cache bundle.json
```

Conversion runs offline and gives the same output every time, so rerun it until
the result looks right. It prints a report of anything it could not map.

- Page ids are derived from Notion ids. Mentions resolve whichever page comes
  first, and old Notion URLs can be mapped to the new pages.
- Databases become collections, with their properties, views, filters and sorts.
- If you kept a Notion database mapping URL slugs to pages, `--slug-db=<its id>`
  turns its rows into each page's slugs: the first row per page is the main slug,
  the rest are aliases. A 描述 (description) column becomes the page description.

### 3. Upload

```sh
MYO_CMS_EMAIL=you@example.com MYO_CMS_PASSWORD='…' \
  bunx tsx scripts/notion/upload.ts https://your-instance <workspace id> bundle.json [--parent=<page id>] [--sync]
```

This imports like the HTML export above. Use `--sync` if old Notion URLs should
map to the new pages: that needs the ids derived from Notion's.

## After the import

Imported pages are not public and have no access settings of their own: they
inherit from where they went. Publish the root once if the site should show
them. Check a few pages with embedded databases and
mentions, then open **Settings** to create the tokens your site needs
([API](api.md)).

Notion has no galleries in a page, so pictures are often laid out in columns. To turn
columns holding nothing but pictures into [galleries](syntax/markdown.md), list them first, then
add `--write`; `--page=<id>` keeps to one page and what is under it. Private pages need a `full` token:

```sh
MYO_CMS_TOKEN=… bunx tsx scripts/columns-to-gallery.ts https://your-instance [--page=<page id>] [--write]
```
