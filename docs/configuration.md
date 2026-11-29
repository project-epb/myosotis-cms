# Configuration

## Secrets and variables

| Name | Kind | What it does | Default |
| --- | --- | --- | --- |
| `BETTER_AUTH_SECRET` | secret | Signs login sessions. 32+ random characters. Changing it signs everyone out | — |
| `ALLOW_REGISTER` | var | `"true"` lets the first visitor create the owner account while the instance has none | `"true"` |
| `DEV_IMPORT` | var | `"1"` opens the bulk import endpoint used by the Notion migration. Leave it `"0"` otherwise | `"0"` |

Set secrets with `bunx wrangler secret put <NAME>`, and variables in the `vars` of
`wrangler.jsonc` or in the dashboard. For local development, put both in
`.dev.vars` (copy `.dev.vars.example`).

## Bindings

Declared in `wrangler.jsonc`. The names on the left are what the code expects;
the resources behind them are yours.

| Binding | Resource | Holds |
| --- | --- | --- |
| `DB` | D1 database | Pages, revisions, accounts, tokens, settings |
| `FILES` | R2 bucket | Uploaded files |
| `LIVE` | Durable Object `LiveHub` | WebSocket hub for live updates in open editors |
| `ANON_CMS_LIMIT` | Rate limiting | Anonymous CMS reads: 60 a minute per IP |
| `ASSETS` | Static assets | The admin web app |

A daily cron (`0 4 * * *`) marks files no page references any more, so the file
manager can offer them for deletion.

## In the app

**Settings** holds everything else:

- the instance name and icon, shown in the sidebar, the login page and the browser
  tab;
- API tokens and their roles ([API](api.md));
- public sites: a workspace alias, a home page, search-engine indexing and a
  canonical URL template.

Page visibility (private, workspace, workspace-editable, public) is set on each
page and inherited by its children.
