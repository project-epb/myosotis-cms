# Migrating from WordPress

The source is a WXR export: **Tools → Export → All content** in the WordPress
admin, or `wp export`. Images and attachments come from a copy of the site's
`wp-content/uploads` folder, since an export only lists their addresses;
without the folder, bodies keep pointing at the old addresses.

## In the admin

Open **Settings → Import**, choose **WordPress**, pick the export file and,
optionally, the uploads folder. The export is converted in the browser and a
report lists what could not be mapped before anything is written. Keep the
page open until the import finishes: it runs as many small requests.

## By script

```sh
bunx tsx scripts/wordpress/convert.ts export.xml bundle.json --uploads=path/to/wp-content/uploads
MYO_CMS_TOKEN=… bunx tsx scripts/notion/upload.ts https://your-instance bundle.json [--parent=<page id>] [--sync]
```

The upload is the same as for Notion ([Migrating from Notion](notion-migration.md)):
a `full` token, or email and password with the workspace id.

## Keeping ids

Page ids are derived from the site's address and post ids. With **keep ids**
(`--sync`), importing the same site again updates its pages in place, and an
import cut off halfway can simply be run again.

## Only a database backup left

If the site is gone and only a `mysqldump` backup remains, turn it into an
export first. With docker running:

```sh
scripts/wordpress/restore/restore.sh backup.sql export.xml
```

It loads the backup into a throwaway WordPress, exports WXR with the site's
own addresses, and removes the containers.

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
