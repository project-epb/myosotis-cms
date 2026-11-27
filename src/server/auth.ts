import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import type { DB } from './db'
import * as schema from './db/schema'

export function createAuth(db: DB, secret: string) {
  return betterAuth({
    database: drizzleAdapter(db, { provider: 'sqlite', schema: { user: schema.user, account: schema.account, session: schema.session, verification: schema.verification } }),
    // No baseURL: better-auth derives the origin from each request, so any dev port works.
    secret,
    // Sign-up stays closed; the single admin account is created by scripts/create-admin.ts.
    emailAndPassword: { enabled: true, disableSignUp: true },
    advanced: {
      // Without baseURL, better-auth would fall back to NODE_ENV (undefined in workerd) and ship
      // non-Secure cookies in production.
      useSecureCookies: !import.meta.env.DEV,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    rateLimit: { enabled: !import.meta.env.DEV },
    session: { expiresIn: 60 * 60 * 24 * 30 },
    // The missing-baseURL warning is expected (see above) and fires on every request.
    logger: { level: 'error' },
  })
}
