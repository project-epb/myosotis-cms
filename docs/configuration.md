# Configuration

## Secrets and variables

| Name | Kind | What it does | Default |
| --- | --- | --- | --- |
| `BETTER_AUTH_SECRET` | secret | Signs login sessions. 32+ random characters. Changing it signs everyone out | — |
| `ALLOW_REGISTER` | var | `"true"` lets the first visitor create the owner account while the instance has none | `"true"` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | secret | A GitHub OAuth App for signing in with GitHub. Its callback URL is `https://<your-instance>/api/auth/callback/github`. Without both, GitHub sign-in is hidden | — |
| `TSX_MODE` | var | Which React component pages run: `off`; `review`, the last body the instance owner approved; `dangerously-full-access`, the latest body, whoever wrote it. Components run on the page with the reader's session. The instance owner can override it in Settings → 实例, after signing in again | `off` |
| `SAFE_MODE` | var | `"true"` runs no user code anywhere, whatever `TSX_MODE` says. Nothing in the app can override it: the way back in after a component goes wrong or a session is stolen | — |
| `READ_ONLY` | secret | While set, nothing can be written anywhere; the value is the reason people see (`true` shows none). Set it as a secret, or the next deploy removes it: see [Read-only for maintenance](deployment.md#read-only-for-maintenance) | — |
| `ENABLE_CSS_PAGES` | var | `"false"` stops style pages (CSS) from loading anywhere, a workspace's global CSS included; they can still be edited. `SAFE_MODE` does the same | `"true"` |

Set secrets with `bunx wrangler secret put <NAME>`, and variables in the `vars` of
`wrangler.jsonc` or in the dashboard. For local development, put both in
`.dev.vars` (copy `.dev.vars.example`).

One is read by the build, not by the Worker: `AGENT_TYPE_CHECK=1` gives agents the type
errors of the components they save. It needs a paid plan: see
[Type errors for agents](deployment.md#type-errors-for-agents).

## Bindings

Declared in `wrangler.jsonc`. The names on the left are what the code expects;
the resources behind them are yours.

| Binding | Resource | Holds |
| --- | --- | --- |
| `DB` | D1 database | Pages, revisions, accounts, tokens, settings |
| `FILES` | R2 bucket | Uploaded files |
| `LIVE` | Durable Object `LiveHub` | WebSocket hub for live updates in open editors |
| `ROOMS` | Durable Object `PageRoom` | One per page: the live, collaboratively edited body |
| `ANON_CMS_LIMIT` | Rate limiting | Anonymous CMS reads: 60 a minute per IP |
| `ANON_COMPONENT_LIMIT` | Rate limiting | Code and data components load for visitors: 300 a minute per IP |
| `ASSETS` | Static assets | The admin web app |
| `LOADER` | Dynamic Worker loader | Runs the type checker for agents. Not in `wrangler.jsonc`: the build adds it with `AGENT_TYPE_CHECK=1` |

A daily cron (`0 4 * * *`) marks files no page references any more, so the file
manager can offer them for deletion, and deletes expired share links. It skips days when the
instance is read-only.

## In the app

**Settings** holds everything else, in two parts.

For the current workspace (its owners):

- its name and icon, shown in the workspace switcher;
- its public site: an alias, a home page, search-engine indexing and a canonical
  URL template;
- its API tokens, their levels and connected pages ([API](api.md));
- its members.

For the instance (the first account):

- the instance name and icon, shown on the login page, in the browser tab and in
  the workspace menu;
- reading preferences.

Page access (member default and published to the web) is set on each page and
inherited by its children.
