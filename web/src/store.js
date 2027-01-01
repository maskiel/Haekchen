import { useEffect, useState } from 'preact/hooks'
import { reduce } from './model.js'

export const isNative = !!globalThis.Capacitor?.isNativePlatform?.()

const load = (k, fallback) => { try { return JSON.parse(localStorage.getItem('hk.' + k)) ?? fallback } catch { return fallback } }
const save = (k, v) => { try { v == null ? localStorage.removeItem('hk.' + k) : localStorage.setItem('hk.' + k, JSON.stringify(v)) } catch { /* Speicher voll */ } }

let server = isNative ? load('server', null) : ''
let token = load('token', null)
let cache = load('cache', null)      // { version, state } – letzter bestätigter Serverstand
let outbox = load('outbox', [])      // noch nicht bestätigte Änderungen
let online = true
let view = null
let toast = null
const listeners = new Set()
const emit = () => { for (const l of listeners) l() }

export function useStore() {
  const [, set] = useState(0)
  useEffect(() => {
    const l = () => set((n) => n + 1)
    listeners.add(l)
    return () => listeners.delete(l)
  }, [])
  view ??= cache && outbox.reduce(reduce, cache.state)
  return { state: view, token, server, online, pending: outbox.length, toast }
}

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

export async function api(method, path, body, base = server) {
  let r
  try {
    r = await fetch(base + path, {
      method, headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000),
    })
  } catch { throw new ApiError('Der Server ist gerade nicht erreichbar.', 0) }
  const data = await r.json().catch(() => null)
  if (r.status === 401 && token) { clearSession(); throw new ApiError('Bitte neu anmelden.', 401) }
  if (!r.ok || !data) throw new ApiError(data?.error ?? 'Der Server antwortet nicht wie erwartet.', r.status || 500)
  return data
}

// ---------- Anmeldung ----------
export async function connectServer(input) {
  const s = input.trim().replace(/\/+$/, '')
  const candidates = /^https?:\/\//i.test(s) ? [s] : [`https://${s}`, `http://${s}`]
  for (const url of candidates) {
    try {
      const r = await fetch(url + '/api/status', { signal: AbortSignal.timeout(6000) })
      if ((await r.json()).app === 'haekchen') {
        server = new URL(r.url).origin
        save('server', server)
        emit()
        return
      }
    } catch { /* nächste Variante versuchen */ }
  }
  throw new ApiError('Unter dieser Adresse antwortet kein Häkchen-Server.', 0)
}
export function forgetServer() { server = null; save('server', null); emit() }

export function setToken(t) {
  token = t
  native.key = ''
  save('token', t)
  emit()
  sync()
  listen()
}
function clearSession() {
  globalThis.HaekchenNative?.disablePush()
  token = null; cache = null; outbox = []; view = null
  for (const k of ['token', 'cache', 'outbox']) save(k, null)
  streamAbort?.abort()
  emit()
}
export async function logout() {
  await api('POST', '/api/logout', {}).catch(() => {})
  clearSession()
}

// ---------- Abgleich ----------
let running = false, again = false, retry = null

export function dispatch(ops) {
  if (!ops.length) return
  outbox = [...outbox, ...ops]
  view = ops.reduce(reduce, view)
  save('outbox', outbox)
  emit()
  sync()
}

export async function sync() {
  if (!token || server === null) return
  if (running) { again = true; return }
  running = true
  const sent = outbox
  const forToken = token
  try {
    const r = await api('POST', '/api/sync', { ops: sent, version: cache?.version })
    if (token !== forToken) return
    if (r.state) cache = { version: r.version, state: r.state }
    outbox = outbox.slice(sent.length)
    view = null
    online = true
    save('outbox', outbox)
    if (r.state) save('cache', cache)
    syncNative()
    if (r.errors.length) showToast(r.errors[0])
    emit()
  } catch (e) {
    if (e.status !== 401) {
      online = false
      emit()
      clearTimeout(retry)
      retry = setTimeout(sync, 10000)
    }
  } finally {
    running = false
    if (again) { again = false; sync() }
  }
}

let streamAbort = null
async function listen() {
  streamAbort?.abort()
  const ac = (streamAbort = new AbortController())
  let delay = 1000
  while (!ac.signal.aborted && token) {
    try {
      // fetch statt EventSource, weil sich dort kein Authorization-Header setzen lässt.
      const r = await fetch(server + '/api/events', { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal })
      if (r.status === 401) { sync(); return }
      if (!r.ok) throw 0
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
      for (let buf = ''; ; ) {
        const { value, done } = await reader.read()
        if (done) break
        delay = 1000
        buf += value
        const parts = buf.split('\n\n')
        buf = parts.pop()
        const version = parts.map((p) => /^data: (\S+)/.exec(p)?.[1]).filter(Boolean).pop()
        if (version && version !== cache?.version) sync()
      }
    } catch { /* neu verbinden */ }
    await new Promise((r) => setTimeout(r, delay))
    delay = Math.min(delay * 2, 30000)
  }
}

export function start() {
  if (token && server !== null) { sync(); listen() }
  const wake = () => { if (document.visibilityState === 'visible') sync() }
  document.addEventListener('visibilitychange', wake)
  addEventListener('online', wake)
  setInterval(wake, 60000)
}

// ---------- Benachrichtigungen (nur Android-App) ----------
// Die native Seite braucht Server, Token und Firebase-Daten, um auch bei geschlossener App zu arbeiten.
const native = { key: '' }
function syncNative() {
  const app = globalThis.HaekchenNative
  if (!app) return
  const config = cache?.state.push
  const on = config && load('pref.push', true)
  const key = on ? JSON.stringify([server, token, config]) : 'aus'
  if (key === native.key) return
  native.key = key
  if (on) app.enablePush(server, token, JSON.stringify(config))
  else app.disablePush()
}
export const pushWanted = () => load('pref.push', true)
export function setPushWanted(on) {
  save('pref.push', on)
  native.key = '' // auch bei erneutem Einschalten die Berechtigung noch einmal anfragen
  syncNative()
  emit()
}

// ---------- Hinweise ----------
let toastTimer
export function showToast(text, undo) {
  toast = { text, undo, key: Date.now() }
  clearTimeout(toastTimer)
  toastTimer = setTimeout(hideToast, undo ? 7000 : 4500)
  emit()
}
export function hideToast() { toast = null; emit() }

// ---------- Kleine Einstellungen je Gerät ----------
export function usePref(key, initial) {
  const [v, set] = useState(() => load('pref.' + key, initial))
  return [v, (n) => { set(n); save('pref.' + key, n) }]
}
