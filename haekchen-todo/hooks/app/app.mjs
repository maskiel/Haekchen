import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { readFile, stat } from 'node:fs/promises'
import { join, extname, normalize, sep } from 'node:path'
import { applyOp, createList, snapshot, OpError } from './ops.mjs'
import { createPush, PushError } from './push.mjs'
import * as auth from './auth.mjs'

const gzipAsync = promisify(gzip)
const USER_COLORS = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'red', 'indigo']
const MINUTE = 60e3, DAY = 864e5
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
  '.apk': 'application/vnd.android.package-archive',
}
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export function createApp({ db, webDir, setupCode, maxUsers = 5, version = 'dev', log = console, pushOptions }) {
  const push = createPush({ db, log, ...pushOptions })
  const boot = randomUUID().slice(0, 8)
  let counter = 0
  const streams = new Set() // { res, sessionId, userId }
  const loginLimit = auth.createLimiter(5)
  const codeLimit = auth.createLimiter(10)
  const currentVersion = () => `${boot}-${counter}`

  const changed = () => {
    counter++
    for (const s of streams) s.res.write(`data: ${currentVersion()}\n\n`)
  }
  const closeStreams = (test) => { for (const s of streams) if (test(s)) s.res.end() }

  const guard = (limiter, key) => {
    const wait = limiter.wait(key)
    if (wait) throw new HttpError(429, `Zu viele Versuche. Bitte ${wait > 90 ? Math.ceil(wait / 60) + ' Minuten' : wait + ' Sekunden'} warten.`)
  }
  const checkName = (v) => {
    const name = String(v ?? '').trim()
    if (!name || name.length > 40) throw new HttpError(400, 'Bitte einen Namen mit höchstens 40 Zeichen angeben.')
    if (db.get('SELECT 1 FROM users WHERE name=?', name)) throw new HttpError(400, 'Diesen Namen gibt es schon.')
    return name
  }
  const checkPassword = (v) => {
    if (typeof v !== 'string' || v.length < 8) throw new HttpError(400, 'Das Passwort braucht mindestens 8 Zeichen.')
    if (v.length > 200) throw new HttpError(400, 'Das Passwort ist zu lang.')
    return v
  }
  const userCount = () => db.get('SELECT COUNT(*) AS n FROM users').n
  const createUser = (name, password, admin) => {
    const userId = randomUUID()
    db.savepoint(() => {
      db.run('INSERT INTO users (id,name,password,admin,color,created_at) VALUES (?,?,?,?,?,?)', userId, name, password, admin ? 1 : 0, USER_COLORS[userCount() % USER_COLORS.length], Date.now())
      createList(db, userId, { id: randomUUID(), name: 'Aufgaben', color: 'blue', icon: '🏠' })
    })
    return userId
  }

  const open = {
    'GET /api/status': () => ({ app: 'haekchen', version, needsSetup: userCount() === 0 }),

    async 'POST /api/setup'({ body }) {
      guard(codeLimit, 'setup')
      if (userCount()) throw new HttpError(409, 'Der Server ist bereits eingerichtet.')
      if (!auth.safeEqual(String(body.code ?? '').trim(), setupCode)) {
        codeLimit.fail('setup')
        throw new HttpError(403, 'Der Einrichtungscode stimmt nicht.')
      }
      const name = checkName(body.name)
      const hash = await auth.hashPassword(checkPassword(body.password))
      if (userCount()) throw new HttpError(409, 'Der Server ist bereits eingerichtet.')
      const userId = createUser(name, hash, true)
      return { token: auth.createSession(db, userId, body.device) }
    },

    async 'POST /api/login'({ body }) {
      const name = String(body.name ?? '').trim().slice(0, 40)
      const key = name.toLowerCase()
      guard(loginLimit, key)
      loginLimit.fail(key) // vorab zählen, damit parallele Anfragen die Bremse nicht umgehen
      const user = db.get('SELECT id,password FROM users WHERE name=?', name)
      if (!(await auth.verifyPassword(String(body.password ?? '').slice(0, 200), user?.password)))
        throw new HttpError(401, 'Name oder Passwort stimmt nicht.')
      loginLimit.reset(key)
      return { token: auth.createSession(db, user.id, body.device) }
    },

    // Löst Einladungen (Passwort festlegen) und Gerätecodes (sofort angemeldet) ein.
    async 'POST /api/redeem'({ body }) {
      guard(codeLimit, 'code')
      const row = auth.findCode(db, body.code)
      if (!row) {
        codeLimit.fail('code')
        throw new HttpError(403, 'Der Code ist falsch oder abgelaufen.')
      }
      codeLimit.reset('code')
      if (row.kind === 'invite') {
        if (body.password === undefined)
          return { needPassword: true, name: db.get('SELECT name FROM users WHERE id=?', row.user_id).name }
        const hash = await auth.hashPassword(checkPassword(body.password))
        if (!db.run('DELETE FROM codes WHERE code_hash=?', row.code_hash).changes) throw new HttpError(403, 'Der Code wurde bereits benutzt.')
        db.run('UPDATE users SET password=? WHERE id=?', hash, row.user_id)
        db.run('DELETE FROM sessions WHERE user_id=?', row.user_id)
        closeStreams((s) => s.userId === row.user_id)
        changed()
      } else db.run('DELETE FROM codes WHERE code_hash=?', row.code_hash)
      return { token: auth.createSession(db, row.user_id, body.device) }
    },
  }

  const admin = (s) => { if (!s.admin) throw new HttpError(403, 'Das darf nur der Administrator.') }

  const secured = {
    'POST /api/sync'({ body, session }) {
      const errors = []
      const ops = Array.isArray(body.ops) ? body.ops.slice(0, 5000) : []
      let applied = 0
      if (ops.length) db.savepoint(() => {
        for (const op of ops) {
          try {
            const event = applyOp(db, session.userId, op)
            applied++
            if (event?.type) push.record(session.userId, event)
          } catch (e) {
            if (!(e instanceof OpError)) log.error('Operation fehlgeschlagen', op?.t, e)
            if (!db.inTransaction()) throw e // alles zurückgerollt: Gerät behält die Änderungen und sendet sie erneut
            errors.push(e instanceof OpError ? e.message : 'Eine Änderung konnte nicht gespeichert werden.')
          }
        }
      })
      if (applied) changed()
      const v = currentVersion()
      return { version: v, errors, state: body.version === v ? undefined : { ...snapshot(db, session.userId), push: push.config() } }
    },
    'POST /api/logout'({ session }) {
      db.run('DELETE FROM sessions WHERE id=?', session.id)
      closeStreams((s) => s.sessionId === session.id)
      return {}
    },
    'GET /api/devices': ({ session }) =>
      db.all('SELECT id,device,created_at AS createdAt,last_seen AS lastSeen FROM sessions WHERE user_id=? ORDER BY last_seen DESC', session.userId)
        .map((d) => ({ ...d, current: d.id === session.id })),
    'DELETE /api/devices/:id'({ session, param }) {
      db.run('DELETE FROM sessions WHERE id=? AND user_id=?', param, session.userId)
      closeStreams((s) => s.sessionId === param && s.userId === session.userId)
      return {}
    },
    // ---------- Benachrichtigungen ----------
    'POST /api/push': ({ body, session }) => push.register(session, body.fid),
    'DELETE /api/push'({ session }) { push.unregister(session); return {} },
    'POST /api/notifications': ({ body, session }) => ({ items: push.since(session, body.after) }),
    async 'POST /api/push/test'({ session }) { await push.test(session); return {} },
    'GET /api/push/status'({ session }) { admin(session); return { projectId: push.config()?.projectId ?? null, error: push.lastError() } },
    async 'POST /api/push/setup'({ body, session }) {
      admin(session)
      await push.configure(Array.isArray(body.files) ? body.files.slice(0, 2) : [])
      changed()
      return {}
    },
    'DELETE /api/push/setup'({ session }) { admin(session); push.disable(); changed(); return {} },
    'POST /api/pair-code': ({ session }) => ({ code: auth.createCode(db, 'pair', session.userId, 10 * MINUTE) }),
    async 'POST /api/password'({ body, session }) {
      const key = 'pw:' + session.userId
      guard(loginLimit, key)
      const user = db.get('SELECT password FROM users WHERE id=?', session.userId)
      if (!(await auth.verifyPassword(String(body.old ?? '').slice(0, 200), user.password))) {
        loginLimit.fail(key)
        throw new HttpError(403, 'Das bisherige Passwort stimmt nicht.')
      }
      db.run('UPDATE users SET password=? WHERE id=?', await auth.hashPassword(checkPassword(body.password)), session.userId)
      db.run('DELETE FROM sessions WHERE user_id=? AND id<>?', session.userId, session.id)
      closeStreams((s) => s.userId === session.userId && s.sessionId !== session.id)
      return {}
    },
    'POST /api/users'({ body, session }) {
      admin(session)
      if (userCount() >= maxUsers) throw new HttpError(400, `Es sind höchstens ${maxUsers} Benutzer erlaubt.`)
      const userId = createUser(checkName(body.name), null, false)
      changed()
      return { id: userId, code: auth.createCode(db, 'invite', userId, 7 * DAY) }
    },
    'POST /api/users/:id/code'({ session, param }) {
      admin(session)
      if (!db.get('SELECT 1 FROM users WHERE id=?', param)) throw new HttpError(404, 'Benutzer nicht gefunden.')
      return { code: auth.createCode(db, 'invite', param, 7 * DAY) }
    },
    'DELETE /api/users/:id'({ session, param }) {
      admin(session)
      if (param === session.userId) throw new HttpError(400, 'Du kannst dich nicht selbst löschen.')
      db.savepoint(() => {
        for (const { id } of db.all('SELECT id FROM lists WHERE owner_id=?', param)) {
          // Geteilte Listen bleiben für die übrigen Mitglieder erhalten.
          const heir = db.get('SELECT user_id FROM members WHERE list_id=? AND user_id<>? LIMIT 1', id, param)
          if (heir) db.run('UPDATE lists SET owner_id=? WHERE id=?', heir.user_id, id)
          else db.run('DELETE FROM lists WHERE id=?', id)
        }
        db.run('DELETE FROM users WHERE id=?', param)
      })
      closeStreams((s) => s.userId === param)
      changed()
      return {}
    },
  }

  function findRoute(method, path) {
    const key = `${method} ${path}`
    if (Object.hasOwn(open, key)) return { handler: open[key], isOpen: true }
    if (Object.hasOwn(secured, key)) return { handler: secured[key] }
    const m = /^(\/api\/[a-z-]+\/)([\w-]+)(\/[a-z]+)?$/.exec(path)
    const pattern = m && `${method} ${m[1]}:id${m[3] ?? ''}`
    return pattern && Object.hasOwn(secured, pattern) ? { handler: secured[pattern], param: m[2] } : null
  }

  async function readBody(req) {
    const chunks = []
    let size = 0
    for await (const c of req) {
      if ((size += c.length) > 4 * 1024 * 1024) throw new HttpError(413, 'Anfrage zu groß.')
      chunks.push(c)
    }
    if (!size) return {}
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (v && typeof v === 'object') return v
    } catch { /* unten */ }
    throw new HttpError(400, 'Ungültige Anfrage.')
  }

  async function send(req, res, status, data) {
    let out = Buffer.from(JSON.stringify(data))
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    if (out.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      out = await gzipAsync(out)
      headers['Content-Encoding'] = 'gzip'
    }
    res.writeHead(status, headers).end(out)
  }

  function stream(req, res, session) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
    res.write(`data: ${currentVersion()}\n\n`)
    const entry = { res, sessionId: session.id, userId: session.userId }
    const beat = setInterval(() => res.write(': \n\n'), 25000)
    streams.add(entry)
    res.on('close', () => { clearInterval(beat); streams.delete(entry) })
  }

  async function serveFile(req, res, path) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Nicht erlaubt.')
    let rel
    try { rel = normalize(decodeURIComponent(path)) } catch { throw new HttpError(400, 'Ungültige Adresse.') }
    if (rel.endsWith(sep)) rel += 'index.html'
    const file = join(webDir, rel)
    if (rel.includes('\0') || !file.startsWith(webDir + sep) || !(await stat(file).catch(() => null))?.isFile()) throw new HttpError(404, 'Nicht gefunden.')
    const data = await readFile(file)
    const headers = { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Length': data.length }
    if (extname(file) === '.html') headers['Content-Security-Policy'] = CSP
    res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : data)
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    let session
    try {
      const path = new URL(req.url, 'http://x').pathname
      if (!path.startsWith('/api/')) return await serveFile(req, res, path)
      // Die Android-App hat einen eigenen Ursprung. "*" ist hier unkritisch, weil es keine Cookies
      // gibt: Ohne das Geräte-Token im Authorization-Header kommt niemand an Daten.
      res.setHeader('Access-Control-Allow-Origin', '*')
      if (req.method === 'OPTIONS') {
        return res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'authorization,content-type',
          'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Private-Network': 'true',
        }).end()
      }
      const route = findRoute(req.method, path)
      session = route?.isOpen ? null : auth.findSession(db, req.headers.authorization)
      if (!route?.isOpen && !session) throw new HttpError(401, 'Bitte neu anmelden.')
      if (path === '/api/events' && req.method === 'GET') return stream(req, res, session)
      if (!route) throw new HttpError(404, 'Nicht gefunden.')
      const body = req.method === 'POST' ? await readBody(req) : {}
      await send(req, res, 200, await route.handler({ body, session, param: route.param }))
    } catch (e) {
      const known = e instanceof HttpError || e instanceof OpError || e instanceof PushError
      if (!known) log.error(e)
      if (res.headersSent) return res.destroy()
      await send(req, res, e.status ?? (known ? 400 : 500), { error: known ? e.message : session ? `Unerwarteter Serverfehler: ${e.message}` : 'Unerwarteter Serverfehler.' })
    }
  })
  server.on('close', () => { closeStreams(() => true); push.close() })
  return server
}
