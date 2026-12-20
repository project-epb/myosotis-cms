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

## Updating

Pull the upstream changes into your fork. `bun run deploy`, and the Workers Builds
pipeline the button set up, apply new database migrations before deploying the
code. Do not skip that step when deploying some other way: new code on an
unmigrated database fails.

Next: [Configuration](configuration.md).
