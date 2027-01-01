import { useEffect, useState } from 'preact/hooks'
import * as m from './model.js'
import * as act from './actions.js'
import { api, dispatch, isNative, logout, pushWanted, setPushWanted, showToast } from './store.js'
import { Avatar, Dialog, Icon, IconButton } from './ui.jsx'

const COLORS = ['blue', 'indigo', 'purple', 'pink', 'red', 'orange', 'green', 'teal']
const COLOR_NAMES = { blue: 'Blau', indigo: 'Indigo', purple: 'Violett', pink: 'Pink', red: 'Rot', orange: 'Orange', green: 'Grün', teal: 'Türkis' }
const ICONS = ['', '🏠', '🛒', '🎁', '🔧', '🌱', '✈️', '📚', '💼', '🎵', '🐾', '❤️']

export function ListDialog({ ctx, list, onClose, onCreated }) {
  const { state, ix } = ctx
  const [name, setName] = useState(list?.name ?? '')
  const [color, setColor] = useState(list?.color ?? COLORS[state.lists.length % COLORS.length])
  const [icon, setIcon] = useState(list?.icon ?? '')
  const [confirm, setConfirm] = useState(false)
  const mine = !list || list.ownerId === state.me
  const others = state.users.filter((u) => u.id !== state.me)
  const [shared, setShared] = useState([])
  const done = list ? ix.roots(list.id).filter((t) => t.done) : []
  const submit = (e) => {
    e.preventDefault()
    if (!name.trim()) return
    if (list) dispatch([{ t: 'list.update', id: list.id, fields: { name: name.trim(), color, icon } }])
    else {
      const id = m.newId()
      dispatch([{ t: 'list.create', list: { id, name: name.trim(), color, icon } }, ...shared.map((userId) => ({ t: 'list.share', id, userId, on: true }))])
      onCreated(id)
    }
    onClose()
  }
  const isMember = (u) => (list ? list.members.includes(u.id) : shared.includes(u.id))
  const share = (u, on) => (list ? dispatch([{ t: 'list.share', id: list.id, userId: u.id, on }]) : setShared(on ? [...shared, u.id] : shared.filter((x) => x !== u.id)))
  const order = (dir) => {
    const i = state.lists.findIndex((l) => l.id === list.id), o = state.lists[i + dir], o2 = state.lists[i + 2 * dir]
    if (o) dispatch([{ t: 'list.update', id: list.id, fields: { position: o2 ? (o.position + o2.position) / 2 : o.position + dir } }])
  }
  return (
    <Dialog title={list ? 'Liste bearbeiten' : 'Neue Liste'} onClose={onClose}>
      <form onSubmit={submit}>
        <label class="field"><span>Name</span><input value={name} maxlength={100} required autoFocus={!list} onInput={(e) => setName(e.target.value)} /></label>
        <div class="swatches" role="radiogroup" aria-label="Farbe">
          {COLORS.map((c) => <button type="button" role="radio" aria-checked={c === color} aria-label={COLOR_NAMES[c]} title={COLOR_NAMES[c]} key={c} data-color={c} onClick={() => setColor(c)} />)}
        </div>
        <div class="emoji" role="radiogroup" aria-label="Symbol">
          {ICONS.map((i) => <button type="button" role="radio" aria-checked={i === icon} aria-label={i || 'Kein Symbol'} key={i} onClick={() => setIcon(i)}>{i || <Icon name="list" size={18} />}</button>)}
        </div>
        <h3>Geteilt mit</h3>
        {!others.length && <p class="muted">Noch keine weiteren Benutzer. Der Administrator kann sie in den Einstellungen anlegen.</p>}
        {others.map((u) => (
          <label class="person" key={u.id}><Avatar user={u} /><span>{u.name}{list?.ownerId === u.id && <small> Eigentümer</small>}</span>
            <input type="checkbox" checked={isMember(u)} disabled={!mine} onChange={(e) => share(u, e.target.checked)} /></label>
        ))}
        {list && list.members.length > 1 && <label class="person"><span>Benachrichtigungen<small>Wenn andere in dieser Liste etwas ändern</small></span>
          <input type="checkbox" checked={!list.muted} onChange={(e) => dispatch([{ t: 'list.update', id: list.id, fields: { muted: !e.target.checked } }])} /></label>}
        <div class="actions"><button class="primary">{list ? 'Speichern' : 'Liste anlegen'}</button></div>
      </form>
      {list && <div class="extra">
        <button class="text-btn" onClick={() => order(-1)}><Icon name="up" size={16} />Liste nach oben</button>
        <button class="text-btn" onClick={() => order(1)}><Icon name="down" size={16} />Liste nach unten</button>
        {done.length > 0 && <button class="text-btn" onClick={() => { act.remove(ix, done.map((t) => t.id), `${done.length} erledigte gelöscht`); onClose() }}><Icon name="check" size={16} />Erledigte löschen ({done.length})</button>}
        {!confirm ? <button class="text-btn danger" onClick={() => setConfirm(true)}><Icon name="trash" size={16} />{mine ? 'Liste löschen' : 'Liste verlassen'}</button>
          : <div class="confirm"><p>{mine ? `„${list.name}“ mit allen Aufgaben endgültig löschen${list.members.length > 1 ? ', auch für alle anderen' : ''}?` : `„${list.name}“ verlassen?`}</p>
            <button class="danger-btn solid" onClick={() => { dispatch([mine ? { t: 'list.delete', id: list.id } : { t: 'list.share', id: list.id, userId: state.me, on: false }]); onClose() }}>{mine ? 'Endgültig löschen' : 'Verlassen'}</button>
            <button class="text-btn" onClick={() => setConfirm(false)}>Abbrechen</button></div>}
      </div>}
    </Dialog>
  )
}

function CodeBox({ code, hint, link }) {
  const url = link && `${link}/#code=${code}`
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); showToast('Link kopiert') } catch { showToast('Kopieren geht hier nicht. Bitte den Code abtippen.') }
  }
  return <div class="code-box"><strong>{code}</strong><p>{hint}</p>{url && <button class="text-btn" onClick={copy}><Icon name="link" size={16} />Einladungslink kopieren</button>}</div>
}

const TRIGGERS = [[1, 'Aufgabe eingetragen'], [2, 'Aufgabe erledigt'], [4, 'Aufgabe wieder aktiviert']]

function Notifications({ state, attempt }) {
  const [status, setStatus] = useState(globalThis.HaekchenNative?.pushStatus())
  const wanted = pushWanted()
  useEffect(() => {
    const f = () => setStatus(globalThis.HaekchenNative?.pushStatus())
    addEventListener('haekchen-push', f)
    return () => removeEventListener('haekchen-push', f)
  }, [])
  const text = { ok: 'Aktiv auf diesem Gerät', denied: 'In den Android-Einstellungen nicht erlaubt', pending: 'Wird angemeldet …', off: 'Ausgeschaltet' }[status] ?? status
  return (
    <>
      <h3>Benachrichtigungen</h3>
      {!state.push && <p class="muted">Noch nicht eingerichtet. Das macht der Administrator einmalig für alle.</p>}
      {state.push && isNative && <>
        <label class="person"><span>Auf diesem Gerät<small>{text}</small></span><input type="checkbox" checked={wanted} onChange={(e) => setPushWanted(e.target.checked)} /></label>
        {wanted && status === 'denied' && <button class="secondary" onClick={() => globalThis.HaekchenNative.openNotificationSettings()}>Android-Einstellungen öffnen</button>}
        {wanted && status === 'ok' && <button class="secondary" onClick={() => attempt(async () => { await api('POST', '/api/push/test', {}); showToast('Gesendet. App jetzt schließen, um die Meldung zu sehen.') })}>Testnachricht senden</button>}
      </>}
      {state.push && <>
        <p class="muted">Bei Änderungen anderer in geteilten Listen{isNative ? '' : ', auf Handys mit der Android-App'}:</p>
        {TRIGGERS.map(([bit, label]) => (
          <label class="person" key={bit}><span>{label}</span><input type="checkbox" checked={!!(state.notify & bit)} onChange={() => dispatch([{ t: 'notify.update', mask: state.notify ^ bit }])} /></label>
        ))}
      </>}
    </>
  )
}

function PushSetup({ state, attempt }) {
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (state.push) api('GET', '/api/push/status').then((s) => setError(s.error), () => {}) }, [state.push?.projectId])
  const upload = async (e) => {
    const input = e.target
    const chosen = [...input.files]
    if (!chosen.length) return
    setBusy(true)
    await attempt(async () => {
      if (chosen.length !== 2) throw new Error('Bitte beide Dateien zusammen auswählen.')
      let files
      try { files = await Promise.all(chosen.map(async (f) => JSON.parse(await f.text()))) } catch { throw new Error('Eine der Dateien ist keine gültige JSON-Datei.') }
      await api('POST', '/api/push/setup', { files })
      showToast('Benachrichtigungen sind eingerichtet')
    })
    input.value = ''
    setBusy(false)
  }
  return (
    <>
      <h3>Firebase für Benachrichtigungen</h3>
      <p class="muted">{state.push ? `Eingerichtet mit Projekt ${state.push.projectId}.` : 'Beide Dateien aus der Firebase-Konsole auswählen: google-services.json und den Dienstkontoschlüssel.'}</p>
      {error && <p class="error">Letzter Fehler: {error}</p>}
      <label class={`secondary file ${busy ? 'busy' : ''}`}>{busy ? 'Wird geprüft …' : state.push ? 'Dateien ersetzen' : 'Dateien auswählen'}<input type="file" multiple accept=".json,application/json" disabled={busy} onChange={upload} /></label>
      {state.push && <button class="text-btn danger" onClick={() => attempt(() => api('DELETE', '/api/push/setup'))}>Einrichtung entfernen</button>}
    </>
  )
}

export function SettingsDialog({ ctx, server, onClose, onImport }) {
  const { state } = ctx
  const me = state.users.find((u) => u.id === state.me)
  const [devices, setDevices] = useState([])
  const [pair, setPair] = useState(null)
  const [invite, setInvite] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [error, setError] = useState('')
  const [hasApk, setHasApk] = useState(false)
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? '')
  const origin = server || location.origin
  const attempt = async (fn) => { setError(''); try { await fn() } catch (e) { setError(e.message) } }
  const loadDevices = () => attempt(async () => setDevices(await api('GET', '/api/devices')))
  useEffect(() => {
    loadDevices()
    if (!isNative) fetch('/haekchen.apk', { method: 'HEAD' }).then((r) => setHasApk(r.ok), () => {})
  }, [])
  const chooseTheme = (t) => {
    setTheme(t)
    if (t) { document.documentElement.dataset.theme = t; localStorage.setItem('hk.theme', t) }
    else { delete document.documentElement.dataset.theme; localStorage.removeItem('hk.theme') }
  }
  const form = (fn) => (e) => { e.preventDefault(); const f = e.target; attempt(async () => { await fn(Object.fromEntries(new FormData(f))); f.reset() }) }
  return (
    <Dialog title="Einstellungen" onClose={onClose} wide>
      {error && <p class="error" role="alert">{error}</p>}
      <div class="person me"><Avatar user={me} size={40} /><span>{me.name}<small>{me.admin ? 'Administrator' : 'Benutzer'}</small></span><button class="text-btn" onClick={logout}>Abmelden</button></div>

      <h3>Darstellung</h3>
      <div class="segments">{[['', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([v, l]) => <button key={v} aria-pressed={theme === v} onClick={() => chooseTheme(v)}>{l}</button>)}</div>

      <h3>Geräte</h3>
      {devices.map((d) => (
        <div class="person" key={d.id}><span>{d.device}<small>{d.current ? 'Dieses Gerät' : `Zuletzt aktiv ${new Date(d.lastSeen).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}`}</small></span>
          {!d.current && <button class="text-btn" onClick={() => attempt(async () => { await api('DELETE', `/api/devices/${d.id}`); await loadDevices() })}>Abmelden</button>}</div>
      ))}
      {pair ? <CodeBox code={pair} hint={`Auf dem neuen Gerät „Ich habe einen Code“ wählen. Server: ${origin.replace(/^https?:\/\//, '')}. Gilt 10 Minuten und nur einmal.`} />
        : <button class="secondary" onClick={() => attempt(async () => setPair((await api('POST', '/api/pair-code', {})).code))}>Weiteres Gerät verbinden</button>}
      {hasApk && <a class="secondary" href="/haekchen.apk" download>Android-App herunterladen</a>}

      <Notifications state={state} attempt={attempt} />

      {me.admin && <>
        <h3>Benutzer</h3>
        {state.users.filter((u) => u.id !== me.id).map((u) => (
          <div class="person" key={u.id}><Avatar user={u} /><span>{u.name}<small>{u.pending ? 'Einladung offen' : ''}</small></span>
            {removing === u.id
              ? <><button class="danger-btn solid" onClick={() => attempt(async () => { await api('DELETE', `/api/users/${u.id}`); setRemoving(null) })}>Samt privaten Listen löschen</button><IconButton icon="x" label="Abbrechen" onClick={() => setRemoving(null)} /></>
              : <><button class="text-btn" onClick={() => attempt(async () => setInvite({ name: u.name, code: (await api('POST', `/api/users/${u.id}/code`, {})).code }))}>{u.pending ? 'Neuer Code' : 'Passwort zurücksetzen'}</button><IconButton icon="trash" size={17} label={`${u.name} löschen`} onClick={() => setRemoving(u.id)} /></>}
          </div>
        ))}
        {invite && <CodeBox code={invite.code} link={origin} hint={`Für ${invite.name}. Gilt 7 Tage und nur einmal.`} />}
        <form class="inline" onSubmit={form(async ({ name }) => { const r = await api('POST', '/api/users', { name }); setInvite({ name, code: r.code }) })}>
          <input name="name" required maxlength={40} placeholder="Name der Person" aria-label="Name der Person" /><button class="secondary">Einladen</button>
        </form>
        <PushSetup state={state} attempt={attempt} />
      </>}

      {!__APP__ && <>
        <h3>Umzug</h3>
        <button class="secondary" onClick={onImport}>Aus Microsoft To Do importieren</button>
      </>}

      <h3>Passwort ändern</h3>
      <form class="stack" onSubmit={form(async (d) => { await api('POST', '/api/password', d); showToast('Passwort geändert. Andere Geräte wurden abgemeldet.'); loadDevices() })}>
        <input name="old" type="password" required placeholder="Bisheriges Passwort" aria-label="Bisheriges Passwort" autocomplete="current-password" />
        <input name="password" type="password" required minlength={8} placeholder="Neues Passwort" aria-label="Neues Passwort" autocomplete="new-password" />
        <button class="secondary">Passwort ändern</button>
      </form>
    </Dialog>
  )
}
