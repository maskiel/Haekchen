import { useState } from 'preact/hooks'
import { api, sync } from './store.js'
import { Dialog } from './ui.jsx'
import { chunks, importOps, readExport } from './mstodo.js'
import script from './mstodo-export.ps1?raw'

const COLORS = ['blue', 'green', 'purple', 'orange', 'teal', 'pink', 'indigo', 'red']
const COMMAND = 'powershell -ExecutionPolicy Bypass -File "$HOME\\Downloads\\microsoft-todo-export.ps1"'
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`

function saveScript() {
  // Mit BOM, damit auch das ältere Windows PowerShell die Umlaute richtig liest.
  const url = URL.createObjectURL(new Blob(['\uFEFF', script.replace(/\r?\n/g, '\r\n')], { type: 'application/octet-stream' }))
  Object.assign(document.createElement('a'), { href: url, download: 'microsoft-todo-export.ps1' }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function ImportDialog({ onClose, onOpenList }) {
  const [lists, setLists] = useState(null)
  const [chosen, setChosen] = useState({})
  const [withDone, setWithDone] = useState(true)
  const [plan, setPlan] = useState(null)   // bleibt nach einem Fehler erhalten, damit ein neuer Versuch nichts doppelt anlegt
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const picked = lists?.filter((l) => chosen[l.id]) ?? []
  const lost = picked.reduce((s, l) => ({ recurring: s.recurring + l.lost.recurring, reminders: s.reminders + l.lost.reminders, files: s.files + l.lost.files }), { recurring: 0, reminders: 0, files: 0 })
  const missing = [lost.recurring && count(lost.recurring, 'Wiederholung', 'Wiederholungen'), lost.reminders && count(lost.reminders, 'Erinnerung', 'Erinnerungen'), lost.files && `Dateianhänge von ${count(lost.files, 'Aufgabe', 'Aufgaben')}`].filter(Boolean)

  const open = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    setError('')
    try {
      const l = readExport(await file.text())
      setLists(l)
      setPlan(null)
      setChosen(Object.fromEntries(l.map((x) => [x.id, !x.flagged && x.tasks.length > 0])))
    } catch (x) { setLists(null); setError(x.message) }
  }
  const run = async () => {
    setError('')
    const p = plan ?? picked.map((l, i) => importOps(l, { color: COLORS[i % COLORS.length], withDone }))
    setPlan(p)
    const parts = chunks(p.flatMap((x) => x.ops))
    const errors = []
    try {
      for (const [i, ops] of parts.entries()) {
        setProgress(i / parts.length)
        errors.push(...(await api('POST', '/api/sync', { ops })).errors)
      }
      setResult({ ids: p.map((x) => x.listId), tasks: p.reduce((n, x) => n + x.ops.filter((o) => o.task && !o.task.parentId).length, 0), errors })
    } catch (x) { setError(`${x.message} Du kannst es erneut versuchen, es wird nichts doppelt angelegt.`) }
    setProgress(null)
    sync()
  }
  const undo = async () => {
    setError('')
    try { await api('POST', '/api/sync', { ops: result.ids.map((id) => ({ t: 'list.delete', id })) }); sync(); setResult(null); setPlan(null) } catch (x) { setError(x.message) }
  }
  const locked = !!plan || progress !== null

  return (
    <Dialog title="Aus Microsoft To Do importieren" onClose={() => progress === null && onClose()} wide>
      {error && <p class="error" role="alert">{error}</p>}
      {result ? <>
        <p>{count(result.ids.length, 'Liste', 'Listen')} mit {count(result.tasks, 'Aufgabe', 'Aufgaben')} übernommen.</p>
        {result.errors.length > 0 && <p class="error">{count(result.errors.length, 'Eintrag fehlt', 'Einträge fehlen')}: {result.errors[0]}</p>}
        <p class="muted import-hint">Die Listen sind noch nicht geteilt. Lösche jetzt die Exportdatei microsoft-todo.json, sie enthält alle deine Aufgaben. Den Lesezugriff kannst du unter <a href="https://account.live.com/consent/Manage" target="_blank" rel="noreferrer noopener">account.live.com/consent/Manage</a> entfernen („Microsoft Graph Command Line Tools“).</p>
        <div class="actions"><button class="text-btn danger" onClick={undo}>Import rückgängig machen</button><button class="primary" onClick={() => { onClose(); onOpenList(result.ids[0]) }}>Zur ersten Liste</button></div>
      </> : <>
        {!lists && <ol class="steps">
          <li>Lade am Windows-PC das Export-Skript herunter. Es liest nur und ändert in To Do nichts.<br /><button class="secondary" onClick={saveScript}>Export-Skript herunterladen</button></li>
          <li>Öffne PowerShell über das Startmenü, füge diese Zeile ein und drücke Enter. Liegt die Datei nicht im Ordner Downloads, passe den Pfad an.<input class="command" readonly value={COMMAND} aria-label="Befehl" onFocus={(e) => e.target.select()} /></li>
          <li>Melde dich auf der Microsoft-Seite an, die sich öffnet, und gib dort den angezeigten Code ein.</li>
          <li>Wähle die Datei <strong>microsoft-todo.json</strong> aus. Sie liegt neben dem Skript.</li>
        </ol>}
        {!locked && <label class="secondary file">{lists ? 'Andere Datei auswählen' : 'Datei auswählen'}<input type="file" accept=".json,application/json" onChange={open} /></label>}
        {lists && <>
          <h3>Was soll übernommen werden?</h3>
          {lists.map((l) => <label class="person" key={l.id}><span>{l.name}<small>{l.open} offen, {l.done} erledigt{l.shared && ', in To Do geteilt'}{l.flagged && ', gekennzeichnete E-Mails'}</small></span>
            <input type="checkbox" disabled={locked} checked={!!chosen[l.id]} onChange={(e) => setChosen({ ...chosen, [l.id]: e.target.checked })} /></label>)}
          {!lists.length && <p class="muted">In der Datei sind keine Listen.</p>}
          <label class="person import-done"><span>Auch erledigte Aufgaben<small>Als Erledigt-Datum gilt der Tag des Imports</small></span><input type="checkbox" disabled={locked} checked={withDone} onChange={(e) => setWithDone(e.target.checked)} /></label>
          {missing.length > 0 && <p class="muted import-hint">Nicht übernommen, weil Häkchen das nicht kennt: {missing.join(', ')}.</p>}
          <div class="actions"><button class="primary" disabled={!picked.length || progress !== null} onClick={run}>{progress !== null ? `Wird übernommen … ${Math.round(progress * 100)} %` : plan ? 'Erneut versuchen' : `${count(picked.length, 'Liste', 'Listen')} importieren`}</button></div>
        </>}
      </>}
    </Dialog>
  )
}
