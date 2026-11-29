import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import type { DB } from './db'
import * as schema from './db/schema'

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
    // The missing-baseURL warning is expected (see above) and fires on every request.
    logger: { level: 'error' },
  })
}
