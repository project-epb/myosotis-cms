# Migrating from WordPress

Two sources work, and give the same result:

- **A WXR export**, if the site still runs: **Tools → Export → All content** in
  the WordPress admin (or `wp export`).
- **A database dump** made with `mysqldump` (the `.sql` file most hosts and
  backup plugins give you), if only a backup is left. No MySQL server is needed.

Either way, images and attachments come from a copy of the site's
`wp-content/uploads` folder; a WXR export only lists their addresses. Without
the folder, bodies keep pointing at the old addresses.

```sh
bunx tsx scripts/wordpress/convert.ts site.sql-or-export.xml bundle.json --uploads=path/to/wp-content/uploads
MYO_CMS_TOKEN=… bunx tsx scripts/notion/upload.ts https://your-instance bundle.json [--parent=<page id>] [--sync]
```

The upload is the same as for Notion ([Migrating from Notion](notion-migration.md)):
a `full` token, or email and password with the workspace id. `--sync` keeps
ids derived from the site's address and post ids, so converting and uploading
again updates the pages in place, from either source.

For a dump, the table prefix (`wp_` by default) is found from the dump; pass
`--prefix=` if it holds more than one site.

## What you get

- A page named after the site, with its tagline as description.
- Under it, a collection **文章** holding every post, with 发布日期, 状态,
  分类 (nested categories as `parent/child`), 标签, 作者 and 原链接 (the post's
  old address), newest first.
- The site's pages next to it, in their own tree.
- Excerpts become page descriptions, featured images page covers.

Drafts, pending, private and scheduled posts are imported too; auto-drafts,
trash, revisions, menus, forms and other post types are not, and the report
lists them. Comments are not imported.

## Bodies

Gutenberg and classic-editor bodies both become Myosotis markdown. Images that
point into `wp-content/uploads` are uploaded from the folder, the original
rather than a resized copy. Links to other imported posts and pages become
page links. `[ref]…[/ref]` becomes a footnote; other shortcodes stay as text.

Theme markup (cards, rows, wrappers) keeps its content and loses the element;
dynamic blocks (search, latest posts) and scripts are dropped. The report
printed by `convert.ts` counts each of these, and lists links and uploads it
could not map, so you know what to check.
