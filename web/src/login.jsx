import { useEffect, useState } from 'preact/hooks'
import { api, connectServer, forgetServer, isNative, setToken } from './store.js'
import { Icon } from './ui.jsx'

function deviceName() {
  const ua = navigator.userAgent
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Linux'
  const model = /Android [^;]+; ([^;)]+?)( Build|\)|;)/.exec(ua)?.[1]
  if (isNative) return `Android-App${model && model !== 'K' ? ` (${model})` : ''}`
  return `${/Edg\//.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome/.test(ua) ? 'Chrome' : 'Browser'} auf ${os}`
}

function Form({ fields, submit, onSubmit, intro, title }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form onSubmit={async (e) => {
      e.preventDefault()
      setBusy(true); setError('')
      try { await onSubmit(Object.fromEntries(new FormData(e.target))) } catch (x) { setError(x.message) }
      setBusy(false)
    }}>
      <h1>{title}</h1>
      {intro && <p class="muted">{intro}</p>}
      {fields.map(([name, label, props], i) => (
        <label class="field" key={name}><span>{label}</span><input name={name} required autoFocus={i === 0} autocapitalize="off" {...props} /></label>
      ))}
      {error && <p class="error" role="alert">{error}</p>}
      <button class="primary" disabled={busy}>{busy ? 'Einen Moment …' : submit}</button>
    </form>
  )
}

const codeProps = { autocomplete: 'off', placeholder: 'ABCD-EFGH', class: 'code-input', autocapitalize: 'characters' }

export function Login({ server }) {
  const [mode, setMode] = useState('login')
  const [status, setStatus] = useState(null)
  const [invite, setInvite] = useState(null)
  const [error, setError] = useState('')
  const linkCode = /^#code=([\w-]+)/.exec(location.hash)?.[1]

  const redeem = async ({ code }) => {
    const r = await api('POST', '/api/redeem', { code, device: deviceName() })
    if (r.needPassword) return setInvite({ code, name: r.name })
    history.replaceState(null, '', location.pathname)
    setToken(r.token)
  }
  useEffect(() => {
    if (server === null) return
    api('GET', '/api/status').then(setStatus, (e) => setError(e.message))
    if (linkCode) redeem({ code: linkCode }).catch((e) => { setMode('code'); setError(e.message) })
  }, [server])

  let content
  if (server === null) content = (
    <Form key="s" title="Mit deinem Server verbinden" intro="Die Adresse, unter der Häkchen auf deinem Umbrel läuft." submit="Verbinden"
      fields={[['url', 'Serveradresse', { placeholder: 'umbrel.local:4287', inputmode: 'url', autocomplete: 'url', defaultValue: 'umbrel.local:4287' }]]}
      onSubmit={({ url }) => connectServer(url)} />
  )
  else if (invite) content = (
    <Form key="i" title={`Hallo ${invite.name}!`} intro="Leg ein Passwort fest, dann kann es losgehen." submit="Loslegen"
      fields={[['password', 'Neues Passwort (mindestens 8 Zeichen)', { type: 'password', minlength: 8, autocomplete: 'new-password' }]]}
      onSubmit={async ({ password }) => {
        const r = await api('POST', '/api/redeem', { code: invite.code, password, device: deviceName() })
        history.replaceState(null, '', location.pathname)
        setToken(r.token)
      }} />
  )
  else if (status?.needsSetup) content = (
    <Form key="n" title="Häkchen einrichten" submit="Konto anlegen"
      intro="Der Einrichtungscode steht in Umbrel als Standardpasswort der App. So kann nur das erste Konto anlegen, wer Zugang zum Umbrel hat."
      fields={[['code', 'Einrichtungscode', { autocomplete: 'off' }], ['name', 'Dein Name', { autocapitalize: 'words', autocomplete: 'username', maxlength: 40 }],
        ['password', 'Passwort (mindestens 8 Zeichen)', { type: 'password', minlength: 8, autocomplete: 'new-password' }]]}
      onSubmit={async (d) => setToken((await api('POST', '/api/setup', { ...d, device: deviceName() })).token)} />
  )
  else if (mode === 'code') content = (
    <>
      <Form key="c" title="Code eingeben" intro="Einladungscode oder Gerätecode aus den Einstellungen eines angemeldeten Geräts." submit="Weiter"
        fields={[['code', 'Code', codeProps]]} onSubmit={redeem} />
      <button class="text-btn" onClick={() => { setMode('login'); setError('') }}>Mit Name und Passwort anmelden</button>
    </>
  )
  else content = (
    <>
      <Form key="l" title="Anmelden" intro="Nur einmal nötig. Dieses Gerät bleibt danach angemeldet." submit="Anmelden"
        fields={[['name', 'Name', { autocomplete: 'username' }], ['password', 'Passwort', { type: 'password', autocomplete: 'current-password' }]]}
        onSubmit={async (d) => setToken((await api('POST', '/api/login', { ...d, device: deviceName() })).token)} />
      <button class="text-btn" onClick={() => setMode('code')}>Ich habe einen Code</button>
    </>
  )
  return (
    <main class="login">
      <div class="login-card">
        <img src="/icon.svg" width="56" height="56" alt="" />
        {error && <p class="error" role="alert">{error}</p>}
        {content}
        {isNative && server && <button class="text-btn" onClick={() => { setStatus(null); setError(''); forgetServer() }}><Icon name="back" size={14} /> Anderer Server</button>}
      </div>
    </main>
  )
}
