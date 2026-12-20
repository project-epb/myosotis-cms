// Usage: ADMIN_PASSWORD=… bunx tsx scripts/reset-admin.ts <email> <name> [--remote]
// Account recovery. Sign-up only creates the first account (see core/instance.ts); this takes over that
// account: its email, name and password are overwritten, every other login method (GitHub link, passkeys) and
// session is dropped. Passkeys must go too: with one on the account, re-authentication accepts only a passkey.
// With no user yet, it creates one. Also the way back in after a forgotten password.
import { execFileSync } from 'node:child_process'
import { hashPassword } from 'better-auth/crypto'
import { ulid } from 'ulid'

const [email, name, flag] = process.argv.slice(2)
const password = process.env.ADMIN_PASSWORD
if (!email || !name || !password || password.length < 8) {
  console.error('usage: ADMIN_PASSWORD=<8+ chars> tsx scripts/reset-admin.ts <email> <name> [--remote]')
  process.exit(1)
}
const target = flag === '--remote' ? '--remote' : '--local'
const d1 = (sql: string) => {
  const out = execFileSync('wrangler', ['d1', 'execute', 'DB', target, '--json', '--command', sql], { encoding: 'utf8' })
  return JSON.parse(out) as { results: Record<string, unknown>[] }[]
}
const q = (s: string) => `'${s.replace(/'/g, "''")}'`

const [first] = d1('SELECT id FROM user ORDER BY created_at, id LIMIT 1')[0].results as { id: string }[]
const userId = first?.id ?? ulid()
const now = Date.now()
const hash = await hashPassword(password)
d1([
  first
    ? `UPDATE user SET email = ${q(email.toLowerCase())}, name = ${q(name)}, email_verified = 1, updated_at = ${now} WHERE id = ${q(userId)};`
    : `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (${q(userId)}, ${q(name)}, ${q(email.toLowerCase())}, 1, ${now}, ${now});`,
  `DELETE FROM account WHERE user_id = ${q(userId)};`,
  `DELETE FROM session WHERE user_id = ${q(userId)};`,
  `DELETE FROM passkey WHERE user_id = ${q(userId)};`,
  `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (${q(ulid())}, ${q(userId)}, 'credential', ${q(userId)}, ${q(hash)}, ${now}, ${now});`,
].join('\n'))
console.log(`${first ? 'took over' : 'created'} user ${userId} as ${email} (${target.slice(2)})`)
