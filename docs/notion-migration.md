# Migrating from Notion

The migration reads pages you have **published to the web** in Notion, the same
data Notion's public pages load, and writes them into Myosotis. Nothing is lost
silently. Blocks Myosotis cannot render yet are kept as placeholders, and links
to pages outside the migration stay as links to notion.so.

It runs in three stages, each a script you run on your own machine.

## 1. Crawl

```sh
NODE_USE_ENV_PROXY=1 bunx tsx scripts/notion/crawl.ts ./notion-cache <root page id>...
```

The crawl walks the published pages under each root and caches their data and
attachments in `./notion-cache`. Attachment links from Notion expire within hours,
so files are downloaded as the crawl goes. `NODE_USE_ENV_PROXY=1` makes Node honour
`https_proxy` if you need a proxy to reach Notion.

## 2. Convert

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

## 3. Upload

Set `DEV_IMPORT` to `"1"` on the instance, then:

```sh
MYO_CMS_EMAIL=you@example.com MYO_CMS_PASSWORD='…' \
  bunx tsx scripts/notion/upload.ts https://your-instance <workspace id> bundle.json
```

Files go up first, then pages, parents before children. `--reset` empties the
instance before importing, to start over. **It deletes every page.** Set
`DEV_IMPORT` back to `"0"` afterwards.

## After the import

The first root page is set to public and everything under it inherits that, since
it was all published in Notion. Make pages private where that is not what you
want. Check a few pages with embedded databases and
mentions, then open **Settings** to create the tokens your site needs
([API](api.md)).
