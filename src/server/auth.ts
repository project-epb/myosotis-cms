import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import type { DB } from './db'
import * as schema from './db/schema'

const NAME_MAX = 40

/** `allowSignUp` is decided per request by the caller (see core/instance.ts); sign-in is always on. */
export function createAuth(db: DB, secret: string, allowSignUp = false) {
  return betterAuth({
    database: drizzleAdapter(db, { provider: 'sqlite', schema: { user: schema.user, account: schema.account, session: schema.session, verification: schema.verification, rateLimit: schema.rateLimit } }),
    // No baseURL: better-auth derives the origin from each request, so any dev port works.
    secret,
    // Sign-up only ever creates the first (owner) account; scripts/reset-admin.ts recovers it.
    emailAndPassword: { enabled: true, disableSignUp: !allowSignUp },
    advanced: {
      // Without baseURL, better-auth would fall back to NODE_ENV (undefined in workerd) and ship
      // non-Secure cookies in production.
      useSecureCookies: !import.meta.env.DEV,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    rateLimit: {
      enabled: !import.meta.env.DEV,
      storage: 'database',
      // The default sign-in rule (3 per 10 s) still allows ~26k guesses a day.
      customRules: { '/sign-in/email': { window: 600, max: 10 } },
    },
    session: { expiresIn: 60 * 60 * 24 * 30 },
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
    // The missing-baseURL warning is expected (see above) and fires on every request.
    logger: { level: 'error' },
  })
}
