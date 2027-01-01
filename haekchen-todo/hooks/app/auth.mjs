import { scrypt, randomBytes, randomInt, createHash, timingSafeEqual, randomUUID } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)
const PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // ohne leicht verwechselbare Zeichen

export const sha256 = (s) => createHash('sha256').update(s).digest('hex')
export const safeEqual = (a, b) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)))

export async function hashPassword(password) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await scryptAsync(password, salt, 32, PARAMS)).toString('hex')}`
}

const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(32)}`
export async function verifyPassword(password, stored) {
  // Auch bei unbekanntem Namen rechnen, damit die Antwortzeit nichts verrät.
  const [salt, hash] = (stored ?? DUMMY).split(':')
  const actual = await scryptAsync(password, Buffer.from(salt, 'hex'), 32, PARAMS)
  return timingSafeEqual(actual, Buffer.from(hash, 'hex')) && !!stored
}

export const normalizeCode = (c) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

export function createCode(db, kind, userId, ttl) {
  const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
  db.run('DELETE FROM codes WHERE user_id=? AND kind=?', userId, kind)
  db.run('INSERT INTO codes VALUES (?,?,?,?)', sha256(code), kind, userId, Date.now() + ttl)
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

export const findCode = (db, code) =>
  db.get('SELECT * FROM codes WHERE code_hash=? AND expires_at>?', sha256(normalizeCode(code)), Date.now())

export function createSession(db, userId, device) {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  db.run('INSERT INTO sessions VALUES (?,?,?,?,?,?)', randomUUID(), sha256(token), userId,
    String(device || 'Unbekanntes Gerät').slice(0, 80), now, now)
  return token
}

export function findSession(db, header) {
  const token = /^Bearer (\S{20,100})$/.exec(header ?? '')?.[1]
  if (!token) return null
  const s = db.get(`SELECT s.id, s.user_id AS userId, s.last_seen, u.admin FROM sessions s
    JOIN users u ON u.id=s.user_id WHERE token_hash=?`, sha256(token))
  if (s && Date.now() - s.last_seen > 60000) db.run('UPDATE sessions SET last_seen=? WHERE id=?', Date.now(), s.id)
  return s ?? null
}

// Bremst Rateversuche: nach `free` Fehlversuchen wächst die Sperre bis auf 15 Minuten.
// Bewusst pro Konto statt pro IP, weil hinter dem Umbrel-Proxy alle dieselbe IP haben können.
export function createLimiter(free = 5) {
  const entries = new Map()
  return {
    wait(key) {
      const e = entries.get(key)
      return e ? Math.max(0, Math.ceil((e.until - Date.now()) / 1000)) : 0
    },
    fail(key) {
      if (entries.size > 1000) entries.clear()
      const e = entries.get(key) ?? { count: 0, until: 0 }
      e.count++
      if (e.count >= free) e.until = Date.now() + Math.min(900, 15 * 2 ** (e.count - free)) * 1000
      entries.set(key, e)
    },
    reset: (key) => entries.delete(key),
  }
}
