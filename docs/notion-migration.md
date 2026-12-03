# Migrating from Notion

There are two sources. Both keep page ids derived from Notion's, so importing
again updates the same pages instead of duplicating them. Nothing is lost
silently: blocks Myosotis cannot render yet are kept as placeholders, and links
to pages outside the import stay as links to notion.so.

- **Notion's HTML export** (page menu → Export → HTML, with subpages). Nothing
  needs to be published, and it keeps layout and databases well. Import it in
  the admin, or with a script.
- **The crawler**, which reads pages you have **published to the web**. It also
  carries what the HTML export lacks: views with their filters and sorts, and
  formulas' property types.

## HTML export, in the admin

Choose **Import from Notion** in a page's menu (the export goes under that page)
or the import button at the bottom of the sidebar (top level of the workspace),
and pick the zip. The zip is converted in the browser and a report lists what
could not be mapped before anything is written.

- Pages that exist already, in the same workspace, get a new revision and stay
  where they are. Pages of another workspace or in the trash stop the import
  before anything is written.
- An existing collection keeps its properties and views. The export's properties
  are matched to them by name and type, options by name; what does not match is
  added.
- Formulas become a text property named `<name> (formula)` holding the value at
  export time. Buttons are dropped.
- Access, publishing and slugs are not imported: pages inherit from where they go.

## HTML export, by script

```sh
bunx tsx scripts/notion/convert-html.ts <export.zip or unzipped folder> bundle.json
MYO_CMS_EMAIL=you@example.com MYO_CMS_PASSWORD='…' \
  bunx tsx scripts/notion/upload.ts https://your-instance <workspace id> bundle.json [--parent=<page id>]
```

The same conversion and import API as the admin. Without `--parent` the export
goes to the workspace's top level.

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
  bunx tsx scripts/notion/upload.ts https://your-instance <workspace id> bundle.json [--parent=<page id>]
```

This imports like the HTML export above. To start over instead, set `DEV_IMPORT`
to `"1"` on the instance and add `--reset`: it empties the instance first
(**it deletes every page, in every workspace**) and keeps the bundle's access
settings, so the first root page is public and everything under it inherits
that, since it was all published in Notion. Set `DEV_IMPORT` back to `"0"`
afterwards.

## After the import

Check a few pages with embedded databases and
mentions, then open **Settings** to create the tokens your site needs
([API](api.md)).
