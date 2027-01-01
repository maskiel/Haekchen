// Benachrichtigungen bei Änderungen in geteilten Listen.
// Über Google (Firebase Cloud Messaging) geht nur ein leeres Wecksignal. Die Texte
// holt sich die App anschließend selbst mit ihrem Gerätetoken von diesem Server.
import { createPrivateKey, createSign } from 'node:crypto'

export const PACKAGE = 'de.haekchen.app'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const KEEP = 7 * 864e5

export class PushError extends Error {}

/** Prüft die beiden Dateien aus der Firebase-Konsole, Reihenfolge egal. */
export function parseSetup(files) {
  let service, app
  for (const f of files) {
    if (f?.type === 'service_account') service = f
    else if (f?.project_info && Array.isArray(f.client)) app = f
    else throw new PushError('Eine der Dateien ist weder google-services.json noch ein Dienstkontoschlüssel.')
  }
  if (!app) throw new PushError('Die Datei google-services.json fehlt.')
  if (!service) throw new PushError('Der Dienstkontoschlüssel fehlt.')
  const client = app.client.find((c) => c?.client_info?.android_client_info?.package_name === PACKAGE)
  if (!client) throw new PushError(`In google-services.json fehlt eine Android-App mit dem Paketnamen ${PACKAGE}.`)
  const projectId = String(app.project_info.project_id ?? '')
  if (!/^[a-z0-9-]{4,40}$/.test(projectId) || projectId !== service.project_id) throw new PushError('Die beiden Dateien gehören nicht zum selben Firebase-Projekt.')
  const config = { projectId, senderId: String(app.project_info.project_number ?? ''), appId: String(client.client_info.mobilesdk_app_id ?? ''), apiKey: String(client.api_key?.[0]?.current_key ?? '') }
  if (Object.values(config).some((v) => !v)) throw new PushError('Die Datei google-services.json ist unvollständig.')
  try { createPrivateKey(service.private_key) } catch { throw new PushError('Der Dienstkontoschlüssel ist beschädigt.') }
  if (!service.client_email) throw new PushError('Der Dienstkontoschlüssel ist unvollständig.')
  return { config, service: { email: service.client_email, key: service.private_key, keyId: service.private_key_id } }
}

export function createPush({ db, request = fetch, log = console, delay = 5000, maxDelay = 20000, retryDelay = 2000 }) {
  const load = () => { const r = db.get("SELECT value FROM settings WHERE key='push'"); return r ? JSON.parse(r.value) : null }
  let setup = load()
  let access = null // { token, until, key }
  let lastError = null

  async function accessToken(service) {
    if (access && access.key === service.key && access.until > Date.now()) return access.token
    const now = Math.floor(Date.now() / 1000)
    const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT', kid: service.keyId })}.${part({ iss: service.email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: TOKEN_URL, iat: now, exp: now + 3600 })}`
    const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(service.key, 'base64url')}`
    let r
    try {
      r = await request(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(15000) })
    } catch { throw new PushError('Der Server erreicht Google nicht. Hat der Umbrel eine Internetverbindung?') }
    const data = await r.json().catch(() => ({}))
    if (!r.ok || !data.access_token) throw new PushError(`Google lehnt den Dienstkontoschlüssel ab (${data.error_description ?? data.error ?? r.status}).`)
    access = { token: data.access_token, key: service.key, until: Date.now() + (data.expires_in - 120) * 1000 }
    return access.token
  }

  /** Weckt ein Gerät. Ungültige Registrierungen werden entfernt. */
  async function wake({ session_id: sessionId, fid }) {
    for (let attempt = 0; ; attempt++) {
      let r, data
      try {
        const token = await accessToken(setup.service)
        r = await request(`https://fcm.googleapis.com/v1/projects/${setup.config.projectId}/messages:send`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
          body: JSON.stringify({ message: { fid, data: { neu: '1' }, android: { priority: 'HIGH', ttl: '86400s', collapse_key: 'neu' } } }),
        })
        data = await r.json().catch(() => ({}))
      } catch (e) {
        if (e instanceof PushError && !/erreicht Google/.test(e.message)) throw e
        if (attempt < 3) { await new Promise((ok) => setTimeout(ok, retryDelay * 4 ** attempt)); continue }
        throw e instanceof PushError ? e : new PushError('Google ist gerade nicht erreichbar.')
      }
      if (r.ok) return
      const code = data.error?.details?.find((d) => d.errorCode)?.errorCode
      if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') {
        db.run('DELETE FROM push_devices WHERE session_id=? AND fid=?', sessionId, fid)
        throw new PushError('Das Gerät ist bei Google nicht mehr registriert. App dort einmal öffnen.')
      }
      if (r.status === 401) access = null
      if ((r.status === 401 || r.status === 429 || r.status >= 500) && attempt < 3) { await new Promise((ok) => setTimeout(ok, retryDelay * 4 ** attempt)); continue }
      throw new PushError(`Google meldet: ${data.error?.message ?? r.status}`)
    }
  }

  async function wakeUser(userId, sessionId) {
    if (!setup) return
    const devices = db.all('SELECT session_id,fid FROM push_devices JOIN sessions ON sessions.id=session_id WHERE user_id=?', userId)
      .filter((d) => !sessionId || d.session_id === sessionId)
    for (const d of devices) {
      try { await wake(d); lastError = null } catch (e) {
        lastError = e.message
        log.error('Benachrichtigung fehlgeschlagen:', e.message)
        if (sessionId) throw e
      }
    }
  }

  const store = (userId, title, body, listId = null, taskId = null) =>
    db.run('INSERT INTO notifications (user_id,title,body,list_id,task_id,created_at) VALUES (?,?,?,?,?,?)', userId, title, body, listId, taskId, Date.now())

  // ---------- Ereignisse kurz sammeln ----------
  const groups = new Map() // `${actor}:${list}` -> { actor, listId, tasks, first, timer }

  function record(actor, e) {
    if (!setup) return
    const key = `${actor}:${e.listId}`
    const g = groups.get(key) ?? { actor, listId: e.listId, tasks: new Map(), first: Date.now() }
    const t = g.tasks.get(e.taskId) ?? { created: e.type === 'created', was: e.was ?? false }
    t.now = e.type === 'done' ? !e.was : false // was diese Person zuletzt eingestellt hat
    g.tasks.set(e.taskId, t)
    clearTimeout(g.timer)
    g.timer = setTimeout(() => { groups.delete(key); try { flush(g) } catch (x) { log.error(x) } }, Math.max(0, Math.min(delay, g.first + maxDelay - Date.now())))
    g.timer.unref()
    groups.set(key, g)
  }

  function flush({ actor, listId, tasks }) {
    const list = db.get('SELECT name FROM lists WHERE id=?', listId)
    const name = db.get('SELECT name FROM users WHERE id=?', actor)?.name
    if (!list || !name) return
    const created = [], done = [], reopened = []
    for (const [id, before] of tasks) {
      const t = db.get('SELECT id,title,parent_id,done_at FROM tasks WHERE id=? AND list_id=? AND deleted_at IS NULL', id, listId)
      if (!t) continue // inzwischen gelöscht
      if (before.created) created.push(t)
      // Rückgängig hebt sich auf; hat inzwischen jemand anderes umgeschaltet, meldet das dessen Ereignis.
      else if (before.now !== before.was && (t.done_at != null) === before.now) (before.was ? reopened : done).push(t)
    }
    // Beim Abhaken nur die oberste, beim Reaktivieren nur die unterste Aufgabe nennen, der Rest folgt daraus.
    const doneIds = new Set(done.map((t) => t.id)), parents = new Set(reopened.map((t) => t.parent_id))
    const topDone = done.filter((t) => !doneIds.has(t.parent_id)), lowReopened = reopened.filter((t) => !parents.has(t.id))
    const next = topDone.flatMap((t) => db.all('SELECT id,title FROM tasks WHERE after_id=? AND done_at IS NULL AND deleted_at IS NULL', t.id))
      .filter((t) => !created.some((c) => c.id === t.id))

    const line = (list, verb) => {
      if (!list.length) return null
      if (list.length === 1) return `${name} hat „${list[0].title}“ ${verb}`
      const names = list.slice(0, 4).map((t) => t.title).join(', ')
      return `${name} hat ${list.length} Aufgaben ${verb}: ${names}${list.length > 4 ? ' …' : ''}`
    }
    const members = db.all('SELECT user_id,muted,notify FROM members JOIN users ON users.id=user_id WHERE list_id=? AND user_id<>?', listId, actor)
    for (const m of members) {
      if (m.muted) continue
      const parts = [
        m.notify & 1 && line(created, 'eingetragen'),
        m.notify & 2 && line(topDone, 'erledigt'),
        m.notify & 2 && next.length > 0 && `Jetzt dran: ${next.slice(0, 3).map((t) => `„${t.title}“`).join(', ')}`,
        m.notify & 4 && line(lowReopened, 'wieder aktiviert'),
      ].filter(Boolean)
      if (!parts.length) continue
      const target = (m.notify & 2 && (next[0] ?? topDone[0])) || (m.notify & 1 && created[0]) || (m.notify & 4 && lowReopened[0])
      store(m.user_id, list.name, parts.join('\n'), listId, target.id)
      wakeUser(m.user_id)
    }
  }

  return {
    record,
    config: () => setup?.config ?? null,
    lastError: () => lastError,
    async configure(files) {
      const next = parseSetup(files)
      await accessToken(next.service) // Schlüssel sofort bei Google ausprobieren
      db.run("INSERT INTO settings (key,value) VALUES ('push',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(next))
      if (setup?.config.projectId !== next.config.projectId) db.run('DELETE FROM push_devices')
      setup = next
      lastError = null
    },
    disable() {
      db.run("DELETE FROM settings WHERE key='push'")
      db.run('DELETE FROM push_devices')
      setup = access = lastError = null
    },
    register(session, fid) {
      if (typeof fid !== 'string' || !/^[\w:-]{8,512}$/.test(fid)) throw new PushError('Ungültige Registrierung.')
      if (!setup) throw new PushError('Benachrichtigungen sind auf dem Server nicht eingerichtet.')
      // Dieselbe App-Installation gehört immer nur zu einer Anmeldung.
      db.run('DELETE FROM push_devices WHERE fid=? AND session_id<>?', fid, session.id)
      db.run('INSERT INTO push_devices (session_id,fid) VALUES (?,?) ON CONFLICT(session_id) DO UPDATE SET fid=excluded.fid', session.id, fid)
      return { last: db.get('SELECT COALESCE(MAX(id),0) AS n FROM notifications').n }
    },
    unregister: (session) => db.run('DELETE FROM push_devices WHERE session_id=?', session.id),
    registered: (session) => !!db.get('SELECT 1 FROM push_devices WHERE session_id=?', session.id),
    async test(session) {
      if (!db.get('SELECT 1 FROM push_devices WHERE session_id=?', session.id)) throw new PushError('Dieses Gerät ist noch nicht für Benachrichtigungen angemeldet.')
      store(session.userId, 'Häkchen', 'Testnachricht: Benachrichtigungen funktionieren.')
      await wakeUser(session.userId, session.id)
    },
    // Nur Listen, zu denen die Person noch gehört.
    since: (session, after) => db.all(`SELECT id,title,body,list_id AS listId,task_id AS taskId FROM notifications n
      WHERE user_id=? AND id>? AND created_at>? AND (list_id IS NULL OR EXISTS (SELECT 1 FROM members m WHERE m.list_id=n.list_id AND m.user_id=n.user_id))
      ORDER BY id DESC LIMIT 20`, session.userId, Number.isInteger(after) ? after : 0, Date.now() - KEEP).reverse(),
    close() { for (const g of groups.values()) clearTimeout(g.timer) },
  }
}
