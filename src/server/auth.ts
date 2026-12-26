import { betterAuth, type BetterAuthPlugin } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthEndpoint } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { jwt } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import { mcp } from '@better-auth/mcp'
import type { DB } from './db'
import * as schema from './db/schema'

const NAME_MAX = 40

/** The OAuth scope that reaches content; the rest only say who the person is (spec: 2026-12-20-oauth-and-passkey). */
export const CONTENT_SCOPE = 'content'
export const OAUTH_SCOPES = ['openid', 'profile', 'email', 'offline_access', CONTENT_SCOPE]
export const CONSENT_PAGE = '/oauth/consent'
export const mcpResource = (origin: string) => `${origin}/mcp`

export interface AuthOptions {
  secret: string
  /** The request's origin. better-auth's base URL, the OAuth issuer and the passkey relying party all follow it. */
  origin: string
  /** Decided per request by the caller (see core/instance.ts); sign-in is always on. */
  allowSignUp?: boolean
  github?: { clientId: string, clientSecret: string }
  /** Who DEBUG_ONLY_NOAUTH_LOGIN signs in; the endpoint exists only on the dev server. */
  devLogin?: () => Promise<string | null>
  /** Sessions are read and never renewed: a renewal that is refused would fail the reading too. */
  readOnly?: boolean
}

/** Signs in without credentials. Only ever built behind import.meta.env.DEV, so no deployed bundle contains it. */
const devLoginPlugin = (owner: () => Promise<string | null>) => ({
  id: 'dev-login',
  endpoints: {
    devSignIn: createAuthEndpoint('/dev/sign-in', { method: 'POST' }, async ctx => {
      const id = await owner()
      const user = id && await ctx.context.internalAdapter.findUserById(id)
      if (!user) throw new APIError('NOT_FOUND')
      const session = await ctx.context.internalAdapter.createSession(user.id)
      await setSessionCookie(ctx, { session, user })
      return ctx.json({ ok: true })
    }),
  },
}) satisfies BetterAuthPlugin

export function createAuth(db: DB, o: AuthOptions) {
  return betterAuth({
    database: drizzleAdapter(db, {
      provider: 'sqlite',
      schema: {
        user: schema.user, account: schema.account, session: schema.session, verification: schema.verification, rateLimit: schema.rateLimit,
        jwks: schema.jwks, passkey: schema.passkey, oauthClient: schema.oauthClient, oauthResource: schema.oauthResource,
        oauthClientResource: schema.oauthClientResource, oauthRefreshToken: schema.oauthRefreshToken, oauthAccessToken: schema.oauthAccessToken,
        oauthConsent: schema.oauthConsent, oauthClientAssertion: schema.oauthClientAssertion,
      },
    }),
    // Taken from each request rather than configured, so any dev port works.
    baseURL: o.origin,
    secret: o.secret,
    // Sign-up only ever creates the first (owner) account; scripts/reset-admin.ts recovers it.
    emailAndPassword: { enabled: true, disableSignUp: !o.allowSignUp },
    // An unlinked GitHub account follows the same switch as sign-up, so it never makes a second account.
    socialProviders: o.github ? { github: { ...o.github, disableSignUp: !o.allowSignUp } } : {},
    account: {
      // Linking happens only from the account page while signed in: a matching email on GitHub's side must not
      // hand the account over. The owner's GitHub email may differ from the one here.
      accountLinking: { enabled: true, disableImplicitLinking: true, allowDifferentEmails: true },
    },
    // Session JWTs signed with the OAuth key must not pass as access tokens (oauth-provider docs).
    disabledPaths: ['/token'],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      passkey({ rpName: 'Myosotis' }),
      mcp({
        resource: mcpResource(o.origin),
        loginPage: '/login',
        consentPage: CONSENT_PAGE,
        scopes: OAUTH_SCOPES,
        // MCP clients such as claude.ai register themselves; a client gets nothing until the owner signs in and consents.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationAllowedScopes: OAUTH_SCOPES,
        // Clients that call back to http://localhost (Claude Code) register as native apps, which RFC 8252 allows to.
        clientRegistrationDefaultApplicationType: 'infer',
        // The owner's own web apps may call back to localhost while being developed.
        allowInsecureRedirectUri: url => url.hostname === 'localhost' || url.hostname === '127.0.0.1',
        accessTokenExpiresIn: 60 * 60,
        refreshTokenExpiresIn: 60 * 60 * 24 * 30,
      }),
      ...(import.meta.env.DEV && o.devLogin ? [devLoginPlugin(o.devLogin)] : []),
    ],
    advanced: {
      // better-auth would otherwise fall back to NODE_ENV (undefined in workerd) and decide on its own.
      useSecureCookies: !import.meta.env.DEV,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    rateLimit: {
      enabled: !import.meta.env.DEV && !o.readOnly,
      storage: 'database',
      // The default sign-in rule (3 per 10 s) still allows ~26k guesses a day.
      customRules: { '/sign-in/email': { window: 600, max: 10 } },
    },
    session: { expiresIn: 60 * 60 * 24 * 30, disableSessionRefresh: !!o.readOnly },
    // /update-user accepts any name; the app shows it in member lists and history, so it needs one, and short.
    databaseHooks: {
      user: {
        update: {
          before: async user => {
            if (user.name === undefined) return
            const name = String(user.name).trim()
            if (!name) throw new APIError('BAD_REQUEST', { message: '名称不能为空' })
            if ([...name].length > NAME_MAX) throw new APIError('BAD_REQUEST', { message: `名称最多 ${NAME_MAX} 个字` })
            return { data: { ...user, name } }
          },
        },
      },
    },
    logger: { level: 'error' },
  })
}
export type Auth = ReturnType<typeof createAuth>
