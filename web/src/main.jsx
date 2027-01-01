import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import * as m from './model.js'
import * as act from './actions.js'
import { hideToast, isNative, showToast, start, syncNow, usePref, useStore } from './store.js'
import { Avatar, Icon, IconButton } from './ui.jsx'
import { AddTask, Branch, TagBar, TaskRow, TreeView } from './tasks.jsx'
import { Detail } from './detail.jsx'
import { GroupDialog, ListDialog, SettingsDialog } from './dialogs.jsx'
import { ImportDialog } from './import.jsx'
import { Login } from './login.jsx'
import './style.css'

// Navigation über den Hash. Im Browser dient dessen Verlauf für „Zurück“. Die Android-App führt ihn selbst,
// weil die WebView Einträge nach dem Start nicht zuverlässig übernimmt.
const trail = []
const parseHash = () => { const [, view, taskId] = /^#\/([\w-]+)(?:\/([\w-]+))?/.exec(location.hash) ?? []; return { view, taskId } }
function useRoute() {
  const [route, set] = useState(parseHash)
  useEffect(() => { const f = () => set(parseHash()); addEventListener('popstate', f); addEventListener('hashchange', f); return () => { removeEventListener('popstate', f); removeEventListener('hashchange', f) } }, [])
  const go = (hash, replace) => {
    if (isNative && !replace) trail.push(location.hash || '#/')
    if (isNative || replace) history.replaceState(history.state, '', hash)
    else history.pushState({ pushed: true }, '', hash)
    set(parseHash())
  }
  const back = (hash) => (isNative ? go(trail.pop() ?? hash, true) : history.state?.pushed ? history.back() : go(hash, true))
  // Zurück-Taste der App (MainActivity): true heißt, hier gab es noch etwas zu schließen.
  if (isNative) globalThis.haekchenBack = () => {
    const dialog = [...document.querySelectorAll('dialog[open]')].pop()
    if (dialog) dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    else if (route.view) back(route.taskId ? `#/${route.view}` : '#/')
    else return false
    return true
  }
  return { ...route, go, back }
}
const isWide = () => matchMedia('(min-width: 800px)').matches

const SMART = {
  important: { name: 'Wichtig', icon: 'star', color: 'pink' },
  planned: { name: 'Geplant', icon: 'calendar', color: 'teal' },
}

function smartTasks(ctx, view) {
  const open = ctx.state.tasks.filter((t) => !t.done && !m.isHidden(ctx.ix, t))
  if (view === 'important') return open.filter((t) => t.important)
  return open.filter((t) => t.due).sort((a, b) => a.due.localeCompare(b.due))
}

function Sidebar({ ctx, view, onOpen, onNew, onNewGroup, onEditGroup, closedGroups, setClosedGroups, onSettings, query, setQuery, online, pending, busy }) {
  const { state, ix } = ctx
  const me = state.users.find((u) => u.id === state.me)
  const item = (id, name, color, icon, count, extra) => (
    <button key={id} class={`nav ${view === id && !query ? 'current' : ''}`} data-color={color} onClick={() => onOpen(id)} aria-current={view === id ? 'page' : undefined}>
      <span class="nav-icon">{icon}</span><span class="nav-name">{name}</span>{extra}{count > 0 && <span class="count">{count}</span>}
    </button>
  )
  const openCount = (l) => ix.roots(l.id).filter((t) => !t.done && !m.isWaiting(ix, t)).length
  const listItem = (l) => item(l.id, l.name, l.color, l.icon || <Icon name="list" />, openCount(l), l.members.length > 1 && <span class="shared" title="Geteilte Liste"><Icon name="share" size={15} /></span>)
  const groupItem = ({ group, lists }) => {
    const closed = !!closedGroups[group], sum = closed ? lists.reduce((n, l) => n + openCount(l), 0) : 0
    return <div key={'g:' + group} class="nav-group">
      <div class={`nav-group-head ${closed && !query && lists.some((l) => l.id === view) ? 'current' : ''}`}>
        <button class="nav" aria-expanded={!closed} onClick={() => setClosedGroups({ ...closedGroups, [group]: closed ? undefined : true })}>
          <span class="nav-icon"><Icon name="folder" /></span><span class="nav-name">{group}</span>{sum > 0 && <span class="count">{sum}</span>}<Icon name="chevron" size={16} /></button>
        <IconButton icon="dots" size={18} label={`Gruppe ${group} bearbeiten`} onClick={() => onEditGroup(group)} />
      </div>
      {!closed && <div class="nav-sub">{lists.map(listItem)}</div>}
    </div>
  }
  return (
    <nav class="sidebar" aria-label="Listen">
      <button class="profile" onClick={onSettings}><Avatar user={me} size={34} /><span>{me.name}<small>{!online ? `Offline${pending ? `, ${pending} ungesendet` : ''}` : 'Einstellungen'}</small></span><Icon name={online ? 'gear' : 'offline'} size={18} /></button>
      {!online && <button class="sync-now" disabled={busy} onClick={syncNow}>{busy ? 'Wird abgeglichen …' : 'Jetzt synchronisieren'}</button>}
      <label class="search"><Icon name="search" size={17} /><input type="search" placeholder="Suchen" aria-label="Aufgaben suchen" value={query} onInput={(e) => setQuery(e.target.value)} /></label>
      <div class="nav-scroll">
        {Object.entries(SMART).map(([id, s]) => item(id, s.name, s.color, <Icon name={s.icon} />, smartTasks(ctx, id).length))}
        <hr />
        {m.sidebarEntries(state.lists).map((e) => (e.list ? listItem(e.list) : groupItem(e)))}
      </div>
      <div class="new-row"><button class="new-list" onClick={onNew}><Icon name="plus" />Neue Liste</button>{state.lists.length > 0 && <IconButton icon="folder" label="Neue Gruppe" onClick={onNewGroup} />}</div>
    </nav>
  )
}

function Header({ color, icon, title, sub, onBack, children }) {
  return <header class="list-head" data-color={color}><IconButton icon="back" class="only-narrow" label="Zu den Listen" onClick={onBack} />
    <div><h1>{icon && <span>{icon}</span>}{title}</h1>{sub}</div><div class="tools">{children}</div></header>
}

const SORTS = { '': 'Eigene Reihenfolge', title: 'Alphabetisch', due: 'Nach Fälligkeit' }

function ListView({ ctx: base, list, onBack, onEdit }) {
  const { ix, state } = base
  const [filters, setFilters] = usePref('tagFilter', {})
  const tags = m.listTags(state.tasks, list.id)
  // Nur Filter zu noch vorhandenen Tags zählen, sonst bliebe nach dem Entfernen eines Tags unsichtbar etwas ausgeblendet.
  const keys = tags.length ? [...tags.map(m.tagKey), m.UNTAGGED] : []
  const filter = Object.fromEntries(Object.entries(filters[list.id] ?? {}).filter(([k, v]) => v && keys.includes(k)))
  const ctx = { ...base, visible: m.tagFilter(ix, filter, base.showWaiting) }
  const setFilter = (f) => setFilters({ ...filters, [list.id]: f })
  const only = tags.filter((t) => filter[m.tagKey(t)] > 0)
  const newTags = filter[m.UNTAGGED] > 0 ? [] : only
  const add = (raw) => {
    const added = act.addTasks(ix, raw, { listId: list.id, tags: newTags })
    const after = m.indexTasks([...state.tasks, ...added])
    if (added.length && !added.some(m.tagFilter(after, filter, true))) showToast('Angelegt, aber vom Tag-Filter ausgeblendet')
  }
  const [modes, setModes] = usePref('modes', {})
  const [showDone, setShowDone] = usePref('showDone', false)
  const mode = modes[list.id] ?? 'list'
  const roots = ix.roots(list.id)
  const allOpen = roots.filter((t) => !t.done && (ctx.showWaiting || !m.isWaiting(ix, t)))
  const sort = ctx.sorts[list.id] ?? '', setSort = (v) => ctx.setSorts({ ...ctx.sorts, [list.id]: v || undefined })
  const open = m.sortTasks(allOpen.filter(ctx.visible), sort), hidden = allOpen.length - open.length
  const done = m.sortTasks(roots.filter((t) => t.done && ctx.visible(t)).sort((a, b) => b.doneAt - a.doneAt), sort) // ohne Auswahl und bei Gleichstand: zuletzt Erledigtes zuerst
  const waiting = state.tasks.filter((t) => t.listId === list.id && m.isWaiting(ix, t)).length
  const people = list.members.map((id) => state.users.find((u) => u.id === id)).filter(Boolean)
  return (
    <>
      <Header color={list.color} icon={list.icon} title={list.name} onBack={onBack}
        sub={people.length > 1 && <button class="people" onClick={onEdit} title="Freigabe verwalten">{people.map((u) => <Avatar key={u.id} user={u} size={24} />)}</button>}>
        <div class="segments">{[['list', 'Liste'], ['tree', 'Baum']].map(([v, l]) => <button key={v} aria-pressed={mode === v} aria-label={l} title={l} onClick={() => setModes({ ...modes, [list.id]: v })}><Icon name={v} size={16} /><span>{l}</span></button>)}</div>
        <label class={`icon-btn sort-pick ${sort ? 'active' : ''}`} title={`Sortieren: ${SORTS[sort]}`}><Icon name="sort" />
          <select aria-label="Sortieren" value={sort} onChange={(e) => setSort(e.target.value)}>{Object.entries(SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <IconButton icon="dots" label="Liste bearbeiten und teilen" onClick={onEdit} />
      </Header>
      {tags.length > 0 && <TagBar tags={tags} filter={filter} setFilter={setFilter} />}
      <div class="content">
        {sort && <button class="waiting-toggle sort-note" title="Zurück zur eigenen Reihenfolge" aria-label={`${SORTS[sort]} sortiert, zurück zur eigenen Reihenfolge`} onClick={() => setSort('')}><Icon name="sort" size={15} />{SORTS[sort]}<Icon name="x" size={14} /></button>}
        {waiting > 0 && <button class="waiting-toggle" aria-pressed={ctx.showWaiting} onClick={() => ctx.setShowWaiting(!ctx.showWaiting)}><Icon name="clock" size={15} />{ctx.showWaiting ? 'Wartende ausblenden' : `${waiting} ${waiting === 1 ? 'wartet' : 'warten'} noch`}</button>}
        {!open.length && hidden > 0 && <div class="empty"><strong>{only.length ? `Nichts mehr offen für ${only.join(', ')}` : 'Alles ausgeblendet'}</strong></div>}
        {!open.length && !hidden && <div class="empty"><strong>{done.length ? 'Alles erledigt' : 'Noch nichts zu tun'}</strong><p>{done.length ? 'Unten kannst du die nächste Aufgabe eintragen.' : 'Trag unten deine erste Aufgabe ein. Mehrere Zeilen auf einmal einfügen geht auch.'}</p></div>}
        {mode === 'tree' && open.length > 0 ? <TreeView ctx={ctx} roots={open} /> : <ul class="tasks">{open.map((t) => <Branch key={t.id} ctx={ctx} task={t} />)}</ul>}
        {hidden > 0 && <p class="tag-hidden">{hidden === 1 ? '1 Aufgabe' : `${hidden} Aufgaben`} ausgeblendet<button type="button" onClick={() => setFilter({})}>Alle zeigen</button></p>}
        {done.length > 0 && <>
          <button class="done-toggle" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}><Icon name="chevron" size={16} />Erledigt <span>{done.length}</span></button>
          {showDone && <ul class="tasks">{done.map((t) => <Branch key={t.id} ctx={ctx} task={t} />)}</ul>}
        </>}
      </div>
      <div class="add-dock"><AddTask key={list.id} tags={tags} placeholder={newTags.length ? `Aufgabe für ${newTags.join(', ')} hinzufügen` : 'Aufgabe hinzufügen'} onAdd={add} /></div>
    </>
  )
}

function FlatList({ ctx, tasks }) { return <ul class="tasks">{tasks.map((t) => <li key={t.id}><TaskRow ctx={ctx} task={t} context /></li>)}</ul> }

function SmartView({ ctx, view, onBack }) {
  const s = SMART[view], tasks = smartTasks(ctx, view), target = ctx.state.lists[0], today = m.isoDate()
  const groups = view === 'planned'
    ? [['Überfällig', tasks.filter((t) => t.due < today)], ['Heute', tasks.filter((t) => t.due === today)], ['Später', tasks.filter((t) => t.due > today)]].filter(([, l]) => l.length)
    : [[null, tasks]]
  return (
    <>
      <Header color={s.color} icon={<Icon name={s.icon} size={26} />} title={s.name} onBack={onBack} />
      <div class="content">
        {!tasks.length && <div class="empty"><strong>Nichts offen</strong><p>{view === 'important' ? 'Markiere Aufgaben mit dem Stern, dann erscheinen sie hier.' : 'Aufgaben mit Fälligkeitsdatum erscheinen hier.'}</p></div>}
        {groups.map(([name, list]) => <section key={name}>{name && <h2 class="group">{name}</h2>}<FlatList ctx={ctx} tasks={list} /></section>)}
      </div>
      {target && <div class="add-dock"><AddTask key={view} placeholder={`Aufgabe zu „${target.name}“ hinzufügen`} onAdd={(raw) => act.addTasks(ctx.ix, raw, { listId: target.id, ...(view === 'important' ? { important: true } : { due: today }) })} /></div>}
    </>
  )
}

function SearchView({ ctx, query, onBack }) {
  const q = query.toLowerCase()
  const hits = ctx.state.tasks.filter((t) => `${t.title}\n${t.note}\n${t.link}\n${m.tagsOf(t).join('\n')}`.toLowerCase().includes(q)).sort((a, b) => a.done - b.done).slice(0, 200)
  return <><Header color="blue" title={`Suche: ${query}`} onBack={onBack} /><div class="content">{hits.length ? <FlatList ctx={ctx} tasks={hits} /> : <div class="empty"><strong>Nichts gefunden</strong></div>}</div></>
}

function ShareDialogBar({ ctx, text, onDone }) {
  return <div class="share-in" role="dialog" aria-label="Geteilten Inhalt speichern"><p>In welche Liste? <strong>{m.parseInput(text.replace(/\s+/g, ' ')).title}</strong></p>
    <div>{ctx.state.lists.map((l) => <button key={l.id} data-color={l.color} onClick={() => { act.addTasks(ctx.ix, text.replace(/\s+/g, ' '), { listId: l.id, hashtags: false }); onDone(l.id) }}>{l.icon} {l.name}</button>)}<button onClick={() => onDone()}>Abbrechen</button></div></div>
}

function App() {
  const { state, token, server, online, pending, toast, status } = useStore()
  const route = useRoute()
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState(null)
  const [focusSub, setFocusSub] = useState(0)
  const [collapsed, setCollapsed] = usePref('collapsed', {})
  const [showWaiting, setShowWaiting] = usePref('showWaiting', false)
  const [sorts, setSorts] = usePref('sort', {})
  const [closedGroups, setClosedGroups] = usePref('closedGroups', {})
  const [incoming, setIncoming] = useState(null)
  useEffect(() => {
    // Über "Teilen" in Android empfangener Text, siehe MainActivity.java
    const take = () => { const t = globalThis.HaekchenNative?.takeSharedText(); if (t) { setDialog(null); setIncoming(t) } }
    take()
    addEventListener('haekchen-share', take)
    return () => removeEventListener('haekchen-share', take)
  }, [])
  useEffect(() => {
    // Antippen einer Benachrichtigung öffnet die passende Aufgabe.
    const take = () => { const t = globalThis.HaekchenNative?.takeOpenTarget(); if (t) { setDialog(null); setQuery(''); route.go('#/' + t, !!route.view) } }
    take()
    addEventListener('haekchen-open', take)
    return () => removeEventListener('haekchen-open', take)
  }, [])
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && route.taskId && !document.querySelector('dialog[open]')) route.back(`#/${route.view}`) }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  })

  if (!token || server === null) return <Login server={server} />
  if (!state) return <main class="login"><div><p class="muted">{online || status.busy ? 'Aufgaben werden geladen …' : status.reason}</p>{!online && <button class="secondary" disabled={status.busy} onClick={syncNow}>Jetzt synchronisieren</button>}</div></main>

  const ix = m.indexTasks(state.tasks)
  const known = route.view && (SMART[route.view] || state.lists.some((l) => l.id === route.view))
  const view = known ? route.view : state.lists[0]?.id ?? 'important'
  const list = state.lists.find((l) => l.id === view)
  const task = known && ix.byId.get(route.taskId)
  const openTask = (id, sub) => { setFocusSub(sub ? Date.now() : 0); route.go(`#/${view}/${id}`, !!task) }
  const openList = (id, taskId) => route.go(`#/${id}${taskId ? '/' + taskId : ''}`, !!route.taskId || (isWide() && !!route.view))
  const ctx = { state, ix, taskId: task?.id, openTask, openList, collapsed, setCollapsed, showWaiting, setShowWaiting, sorts, setSorts, visible: () => true }
  const toLists = () => { setQuery(''); route.back('#/') }
  const color = query ? 'blue' : list?.color ?? SMART[view].color
  const showMain = known || query.length > 1

  return (
    <div class={`app ${showMain ? 'show-main' : ''} ${task ? 'show-detail' : ''}`} data-color={color}>
      <Sidebar ctx={ctx} view={known || isWide() ? view : null} query={query} setQuery={setQuery} online={online} pending={pending} busy={status.busy}
        onOpen={(id) => { setQuery(''); openList(id) }} onNew={() => setDialog('new')} onNewGroup={() => setDialog({ group: null })} onEditGroup={(group) => setDialog({ group })} closedGroups={closedGroups} setClosedGroups={setClosedGroups} onSettings={() => setDialog('settings')} />
      <main class="main">
        {query.length > 1 ? <SearchView ctx={ctx} query={query} onBack={toLists} />
          : list ? <ListView key={list.id} ctx={ctx} list={list} onBack={toLists} onEdit={() => setDialog('edit')} />
            : <SmartView key={view} ctx={ctx} view={view} onBack={toLists} />}
      </main>
      {task && <Detail key={task.id} ctx={ctx} task={task} focusSub={focusSub} onClose={() => route.back(`#/${view}`)} />}
      {dialog === 'new' && <ListDialog ctx={ctx} onClose={() => setDialog(null)} onCreated={(id) => openList(id)} />}
      {dialog === 'edit' && list && <ListDialog ctx={ctx} list={list} onClose={() => setDialog(null)} />}
      {dialog && 'object' === typeof dialog && <GroupDialog ctx={ctx} group={dialog.group} onClose={() => setDialog(null)} onRenamed={(from, to) => setClosedGroups({ ...closedGroups, [from]: undefined, [to]: closedGroups[from] })} />}
      {dialog === 'settings' && <SettingsDialog ctx={ctx} server={server} onClose={() => setDialog(null)} onImport={() => setDialog('import')} />}
      {!__APP__ && dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} onOpenList={(id) => openList(id)} />}
      {incoming && <ShareDialogBar ctx={ctx} text={incoming} onDone={(id) => { setIncoming(null); if (id) openList(id) }} />}
      {toast && <div class="toast" role="status" key={toast.key}><span>{toast.text}</span>{toast.undo && <button onClick={() => { toast.undo(); hideToast() }}>Rückgängig</button>}</div>}
    </div>
  )
}

start()
render(<App />, document.getElementById('app'))
if (!isNative && 'serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {})
