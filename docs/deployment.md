# Deployment

Myosotis is one Cloudflare Worker with a D1 database, an R2 bucket and two Durable
Object classes. Everything runs on your own Cloudflare account.

## Plan

The **Workers Free** plan is enough. The Durable Objects (live updates, and one room
per page being edited) use SQLite storage, which the free plan supports. Free-plan Durable Objects allow
100,000 requests and 13,000 GB-s a day, and D1 and R2 have their own free
allowances. A personal knowledge base stays far below all of them. Move to
**Workers Paid** if a busy public site starts hitting the daily limits.

## One click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/project-epb/myosotis-cms)

The button forks the repository into your GitHub account, creates the D1 database,
R2 bucket and Durable Objects, and asks for one secret, `BETTER_AUTH_SECRET`. Any
random string of 32 or more characters will do (`openssl rand -hex 32`). Later
pushes to the fork redeploy automatically through Workers Builds.

**Then open the site right away** and create your account. See
[First account](#first-account).

## By hand

You need [Bun](https://bun.sh) and a Cloudflare account. Wrangler comes with the
dependencies.

```sh
git clone https://github.com/project-epb/myosotis-cms && cd myosotis-cms
bun install
bunx wrangler login
bunx wrangler d1 create sili-cms-db         # put the printed database_id into wrangler.jsonc
bunx wrangler r2 bucket create sili-cms-files
bunx wrangler secret put BETTER_AUTH_SECRET  # a random string of 32+ characters
bun run deploy                               # build, migrate D1, deploy
```

## First account

A fresh instance has no account. While it has none and `ALLOW_REGISTER` is
`"true"` (the default in `wrangler.jsonc`), the login page offers to create one.
That first account is the owner, and registration then closes by itself: every
account has full access, so there is never a second self-made one.

Until you register, anyone who finds the URL could register first. Create your
account as soon as the deployment finishes, or set `ALLOW_REGISTER` to `"false"`
and use the recovery script below instead.

Forgot the password, or want to take over the owner account from the command line:

```sh
ADMIN_PASSWORD='…' bunx tsx scripts/reset-admin.ts you@example.com "Your Name" --remote
```

It sets the password and removes every other way in: sessions, the GitHub link
and passkeys. There is no email reset; access to your Cloudflare account is the
way back in.

Passkeys work only on the domain they were added on. After moving the instance
to another domain, sign in with the password (or GitHub), delete the old passkeys
under Settings → Account, and add new ones.

## Your own domain

In the Cloudflare dashboard, open the Worker, then **Settings → Domains & Routes →
Add → Custom domain**. Keep domains out of `wrangler.jsonc`: deploys leave
dashboard domains alone when the file lists none.

## Type errors for agents

Optional, and needs **Workers Paid**: it uses Dynamic Workers, which the free plan does
not have. When an agent saves a React component page through MCP or `/api/v1`, the
answer then lists the type errors in its source, as the source editor shows them.

Set `AGENT_TYPE_CHECK=1` for the build:

- Workers Builds: **Settings → Build → Variables and secrets**, then retry the latest
  build or push.
- By hand: `AGENT_TYPE_CHECK=1 bun run deploy`, every time. A deploy without it turns
  the feature off again.

It is read when building, so setting it as a variable of the Worker does nothing.

## Updating

Pull the upstream changes into your fork. `bun run deploy`, and the Workers Builds
pipeline the button set up, apply new database migrations before deploying the
code. Do not skip that step when deploying some other way: new code on an
unmigrated database fails.

## Read-only for maintenance

While the variable `READ_ONLY` is set, nothing is written to D1 or R2: not by the
editor, MCP, `/api/v1`, uploads, sign-ins, the daily cron or visitors. Everything
can still be read, and people who are signed in stay signed in. Nobody can sign in
or out. The value is the reason shown in the banner, so write it for the people who
will read it. There is no switch in the app.

Use it before backing up or running a script directly on the database:

1. Make sure nobody is editing, and that no push to the production branch is about
   to deploy: a build applies database migrations whether the site is read-only or not.
2. Turn it on. Wrangler asks for the value; type the reason.

   ```sh
   bunx wrangler secret put READ_ONLY
   ```

   This deploys at once, without a build. New requests are refused within seconds.
   Open pages show the banner without a reload: at their next request, usually within
   half a minute, at the latest once step 3 is over. To check:

   ```sh
   curl -sI https://your-instance/api/instance | grep -i x-myo-read-only
   ```

3. **Wait 5 minutes.** Cloudflare lets a Durable Object that is in use keep running
   the previous version for up to 5 minutes, so a page being edited at that moment
   may still be saved during that time.
4. Back up or migrate. `wrangler d1` commands and scripts using them reach the
   database directly and are not refused. Scripts that go through `/api/v1` are.
5. Turn it off. Open pages load the current content and can be edited again, without
   a reload. A page that was open may need up to 5 minutes, for the same reason as above.

   ```sh
   bunx wrangler secret delete READ_ONLY
   ```

Turning it on needs a deployed version that has read-only mode. If yours does not,
update first.

If either command says that the latest version is not currently deployed, a preview
build of another branch was uploaded last. Deploy the production branch again (retry
its latest build in the dashboard, or `bun run deploy` from it), then repeat the
command. Do not use `wrangler versions secret put` instead: it starts from that
preview version and would put its code online.

Where the variable is set decides whether it lasts:

| Set with | Next automatic deploy | |
| --- | --- | --- |
| `wrangler secret put`, or a **secret** in the dashboard | keeps it | Recommended |
| `vars` in `wrangler.jsonc` | keeps it | Needs a commit and a build to turn on, and again to turn off. Replaces a secret of the same name |
| A plain-text variable in the dashboard, or `wrangler deploy --var` | **removes it** | The site quietly becomes writable in the middle of the work |

What was typed but not yet saved when the site became read-only is not lost:

- If the page did not change in the database meanwhile, it is saved the next time
  someone opens the page.
- If it did change, the page shows what the database holds. The unsaved text is kept
  as a version in the page's history, just before the current one, and the browser it
  was typed in shows a notice from which it can be copied.

Public pages cached while the site is read-only may show the content from before the
migration until read-only is turned off.

Next: [Configuration](configuration.md).
