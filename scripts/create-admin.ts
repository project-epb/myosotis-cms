// Usage: bunx tsx scripts/create-admin.ts <email> <name> [--remote]
// Reads the password from ADMIN_PASSWORD. Sign-up is disabled in the app, so this is the only way in.
import { execFileSync } from 'node:child_process'
import { hashPassword } from 'better-auth/crypto'
import { ulid } from 'ulid'

const [email, name, flag] = process.argv.slice(2)
const password = process.env.ADMIN_PASSWORD
if (!email || !name || !password) {
  console.error('usage: ADMIN_PASSWORD=… tsx scripts/create-admin.ts <email> <name> [--remote]')
  process.exit(1)
}
const q = (s: string) => `'${s.replace(/'/g, "''")}'`
const userId = ulid()
const now = Date.now()
const hash = await hashPassword(password)
const sql = [
  `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (${q(userId)}, ${q(name)}, ${q(email)}, 1, ${now}, ${now});`,
  `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (${q(ulid())}, ${q(userId)}, 'credential', ${q(userId)}, ${q(hash)}, ${now}, ${now});`,
].join('\n')
execFileSync('wrangler', ['d1', 'execute', 'sili-cms-db', flag === '--remote' ? '--remote' : '--local', '--command', sql], { stdio: 'inherit' })
console.log(`created ${email}`)
