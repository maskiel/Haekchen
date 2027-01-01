// Reine Logik ohne Oberfläche: Baum, Ketten, Operationen. Wird in server/test mitgetestet.

export const newId = () => {
  // crypto.randomUUID gibt es nur über HTTPS/localhost, im Heimnetz läuft die App oft über HTTP.
  const b = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

const byPosition = (a, b) => a.position - b.position || a.createdAt - b.createdAt

export function indexTasks(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const children = new Map(), followers = new Map()
  const push = (map, key, t) => (map.has(key) ? map.get(key).push(t) : map.set(key, [t]))
  for (const t of tasks) {
    push(children, byId.has(t.parentId) ? t.parentId : `root:${t.listId}`, t)
    if (byId.has(t.afterId)) push(followers, t.afterId, t)
  }
  for (const c of children.values()) c.sort(byPosition)
  for (const f of followers.values()) f.sort(byPosition)
  return {
    byId,
    roots: (listId) => children.get(`root:${listId}`) ?? [],
    children: (id) => children.get(id) ?? [],
    followers: (id) => followers.get(id) ?? [],
  }
}

export function descendants(ix, id) {
  const out = [], seen = new Set([id])
  const walk = (p) => { for (const c of ix.children(p)) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); walk(c.id) } }
  walk(id)
  return out
}

export function ancestors(ix, task) {
  const out = [], seen = new Set([task.id])
  for (let p = ix.byId.get(task.parentId); p && !seen.has(p.id); p = ix.byId.get(p.parentId)) { seen.add(p.id); out.push(p) }
  return out
}

/** Wartet die Aufgabe noch auf ihren Vorgänger? */
export const isWaiting = (ix, t) => !t.done && !!ix.byId.get(t.afterId) && !ix.byId.get(t.afterId).done
/** Wie isWaiting, berücksichtigt aber auch wartende übergeordnete Aufgaben. */
export const isHidden = (ix, t) => isWaiting(ix, t) || ancestors(ix, t).some((a) => isWaiting(ix, a))

/** Alle Aufgaben, die direkt oder indirekt auf diese folgen. */
export function chainAfter(ix, id) {
  const out = [], seen = new Set([id])
  const walk = (p) => { for (const f of ix.followers(p)) if (!seen.has(f.id)) { seen.add(f.id); out.push(f); walk(f.id) } }
  walk(id)
  return out
}

export function predecessorCandidates(ix, task, tasks) {
  const blocked = new Set([task.id, ...descendants(ix, task.id), ...ancestors(ix, task), ...chainAfter(ix, task.id)].map((t) => t.id ?? t))
  return tasks.filter((t) => t.listId === task.listId && !blocked.has(t.id) && (!t.done || t.id === task.afterId)).sort(byPosition)
}

export const siblings = (ix, t) => (ix.byId.has(t.parentId) ? ix.children(t.parentId) : ix.roots(t.listId))
export const endPosition = (list) => (list.length ? list[list.length - 1].position + 1 : 1)
export function positionAfter(ix, t) {
  const s = siblings(ix, t), next = s[s.findIndex((x) => x.id === t.id) + 1]
  return next ? (t.position + next.position) / 2 : t.position + 1
}

const update = (id, fields) => ({ t: 'task.update', id, fields })

/** Abhaken erledigt auch alle Unteraufgaben, Reaktivieren öffnet auch die übergeordneten. */
export function setDone(ix, task, done) {
  const also = done ? descendants(ix, task.id) : ancestors(ix, task)
  const affected = [task, ...also].filter((t) => t.done !== done)
  return {
    ops: affected.map((t) => update(t.id, { done })),
    undo: affected.map((t) => update(t.id, { done: !done })),
  }
}

/** Löscht samt Unteraufgaben; Nachfolger rücken in der Kette auf. */
export function deleteTasks(ix, ids) {
  const gone = new Map()
  for (const id of ids) for (const t of [ix.byId.get(id), ...descendants(ix, id)]) if (t) gone.set(t.id, t)
  const ops = [], undo = []
  for (const t of gone.values()) for (const f of ix.followers(t.id)) {
    if (gone.has(f.id)) continue
    let prev = t.afterId
    const seen = new Set()
    while (gone.has(prev) && !seen.has(prev)) { seen.add(prev); prev = gone.get(prev).afterId }
    ops.push(update(f.id, { afterId: ix.byId.has(prev) && !gone.has(prev) ? prev : null }))
    undo.push(update(f.id, { afterId: t.id }))
  }
  const batch = newId()
  ops.push({ t: 'task.delete', ids, batch })
  undo.unshift({ t: 'task.restore', batch, tasks: [...gone.values()] })
  return { ops, undo }
}

/** Verschiebt samt Unteraufgaben in eine andere Liste. Ketten nach außen werden dabei gelöst. */
export function moveToList(ix, task, listId, position) {
  const sub = descendants(ix, task.id), inside = new Set(sub.map((t) => t.id))
  const ops = []
  for (const t of [task, ...sub]) for (const f of ix.followers(t.id))
    if (!inside.has(f.id)) ops.push(update(f.id, { afterId: t === task && ix.byId.has(task.afterId) ? task.afterId : null }))
  ops.push(update(task.id, { listId, parentId: null, afterId: null, position }))
  for (const t of sub) ops.push(update(t.id, { listId, ...(t.afterId && !inside.has(t.afterId) ? { afterId: null } : {}) }))
  return ops
}

export const progress = (ix, id) => {
  const d = descendants(ix, id)
  return { total: d.length, done: d.filter((t) => t.done).length }
}

// ---------- Listengruppen ----------
/** Einträge der Seitenleiste: einzelne Listen und Gruppen. Eine Gruppe steht dort, wo ihre erste Liste steht. */
export function sidebarEntries(lists) {
  const entries = [], groups = new Map()
  for (const l of lists) {
    if (!l.group) { entries.push({ list: l }); continue }
    if (!groups.has(l.group)) { groups.set(l.group, { group: l.group, lists: [] }); entries.push(groups.get(l.group)) }
    groups.get(l.group).lists.push(l)
  }
  return entries
}

/** Verschiebt eine Liste innerhalb ihrer Gruppe oder einen ganzen Eintrag { group } | { list } um einen Platz. */
export function moveEntry(lists, { group, list }, dir) {
  const entries = sidebarEntries(lists).map((e) => (e.list ? e : { ...e, lists: [...e.lists] }))
  const inGroup = list?.group && entries.find((e) => e.group === list.group)
  const row = inGroup ? inGroup.lists : entries
  const i = row.findIndex((e) => (inGroup ? e.id === list.id : group ? e.group === group : e.list?.id === list.id)), j = i + dir
  if (i < 0 || j < 0 || j >= row.length) return []
  ;[row[i], row[j]] = [row[j], row[i]]
  return entries.flatMap((e) => e.lists ?? [e.list]).map((l, n) => ({ l, position: n + 1 })).filter(({ l, position }) => l.position !== position)
    .map(({ l, position }) => ({ t: 'list.update', id: l.id, fields: { position } }))
}

// ---------- Sortieren ----------
const byTitle = (a, b) => a.title.localeCompare(b.title, 'de', { numeric: true, sensitivity: 'base' })
/** Sortiert nur die Anzeige, die eigene Reihenfolge bleibt gespeichert. Ohne Fälligkeit steht hinten. */
export function sortTasks(tasks, mode) {
  if (mode === 'title') return [...tasks].sort(byTitle)
  if (mode === 'due') return [...tasks].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  return tasks
}

// ---------- Tags ----------
/** Schlüssel für „Ohne Tag“ im Filter. */
export const UNTAGGED = ''
export const tagKey = (tag) => tag.toLowerCase()
/** Links aus einem Notiztext, ohne angehängte Satzzeichen und Doppelte. */
export function noteLinks(text) {
  const found = (text.match(/\b(?:https?:\/\/|www\.)[^\s<>"„“”]+/gi) ?? []).map((raw) => {
    let l = raw.replace(/[.,;:!?'*\]}]+$/, '')
    while (l.endsWith(')') && l.split(')').length > l.split('(').length) l = l.slice(0, -1).replace(/[.,;:!?]+$/, '')
    return /^www\./i.test(l) ? 'https://' + l : l
  })
  return [...new Set(found)].filter((l) => URL.canParse(l)).slice(0, 20)
}

export const tagsOf = (t) => t.tags ?? [] // zwischengespeicherte Stände vor 1.2.0 kennen keine Tags

/** Alle Tags einer Liste, alphabetisch, ohne Dubletten in anderer Schreibweise. */
export function listTags(tasks, listId) {
  const byKey = new Map()
  for (const t of tasks) if (t.listId === listId) for (const tag of tagsOf(t)) if (!byKey.has(tagKey(tag))) byKey.set(tagKey(tag), tag)
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, 'de'))
}

/** Säubert Tags und übernimmt die in der Liste schon vorhandene Schreibweise. */
export function cleanTags(tags, known = []) {
  const spelling = new Map(known.map((t) => [tagKey(t), t])), out = new Map()
  for (const raw of tags) {
    const tag = raw.replace(/^[#\s]+/, '').replace(/\s+/g, ' ').trim().slice(0, 40).trim()
    if (tag && !out.has(tagKey(tag))) out.set(tagKey(tag), spelling.get(tagKey(tag)) ?? tag)
  }
  return [...out.values()].slice(0, 20)
}

/**
 * Baut aus { Schlüssel: 1 (nur diese) | -1 (ausblenden) } eine Prüffunktion.
 * Unteraufgaben erben die Tags ihrer Eltern; Eltern bleiben sichtbar, solange eine Unteraufgabe passt.
 */
export function tagFilter(ix, filter, showWaiting) {
  const keys = Object.keys(filter), only = keys.filter((k) => filter[k] > 0), hide = keys.filter((k) => filter[k] < 0)
  if (!only.length && !hide.length) return () => true
  const visible = (t, seen = new Set()) => {
    if (seen.has(t.id)) return false
    seen.add(t.id)
    const own = new Set([t, ...ancestors(ix, t)].flatMap(tagsOf).map(tagKey))
    if (hide.some((k) => own.has(k))) return false
    if (!own.size) own.add(UNTAGGED)
    if ((!only.length || only.some((k) => own.has(k))) && !hide.some((k) => own.has(k))) return true
    return ix.children(t.id).some((c) => (t.done || !c.done) && (showWaiting || !isWaiting(ix, c)) && visible(c, seen))
  }
  return (t) => visible(t)
}

const mapId = (arr, id, fn) => arr.map((x) => (x.id === id ? fn(x) : x))

/** Wendet eine Operation sofort lokal an, bevor der Server sie bestätigt. */
export function reduce(state, op) {
  const now = Date.now()
  switch (op.t) {
    case 'list.create': {
      if (state.lists.some((l) => l.id === op.list.id)) return state
      const position = endPosition(state.lists)
      return { ...state, lists: [...state.lists, { icon: '', ...op.list, ownerId: state.me, members: [state.me], position }] }
    }
    case 'list.update':
      return { ...state, lists: mapId(state.lists, op.id, (l) => ({ ...l, ...op.fields })).sort((a, b) => a.position - b.position) }
    case 'notify.update':
      return { ...state, notify: op.mask }
    case 'list.delete':
      return { ...state, lists: state.lists.filter((l) => l.id !== op.id), tasks: state.tasks.filter((t) => t.listId !== op.id) }
    case 'list.share': {
      if (!op.on && op.userId === state.me) return reduce(state, { t: 'list.delete', id: op.id })
      return { ...state, lists: mapId(state.lists, op.id, (l) => ({ ...l, members: [...l.members.filter((m) => m !== op.userId), ...(op.on ? [op.userId] : [])] })) }
    }
    case 'task.create':
      if (state.tasks.some((t) => t.id === op.task.id)) return state
      return { ...state, tasks: [...state.tasks, { parentId: null, afterId: null, note: '', link: '', important: false, due: null, tags: [], done: false, doneAt: null, doneBy: null, createdBy: state.me, createdAt: now, ...op.task }] }
    case 'task.update':
      return { ...state, tasks: mapId(state.tasks, op.id, (t) => ({ ...t, ...op.fields, ...('done' in op.fields ? { doneAt: op.fields.done ? now : null, doneBy: op.fields.done ? state.me : null } : {}) })) }
    case 'task.delete': {
      const ix = indexTasks(state.tasks)
      const gone = new Set(op.ids.flatMap((id) => [id, ...descendants(ix, id).map((t) => t.id)]))
      return { ...state, tasks: state.tasks.filter((t) => !gone.has(t.id)) }
    }
    case 'task.restore': {
      const have = new Set(state.tasks.map((t) => t.id))
      return { ...state, tasks: [...state.tasks, ...(op.tasks ?? []).filter((t) => !have.has(t.id))] }
    }
  }
  return state
}

/** Trennt Tags wie #LIDL vom Text. „#1“ bleibt Text, ebenso eine Eingabe, die nur aus Tags besteht. */
export function parseTags(raw) {
  const tags = []
  const text = raw.replace(/(^|\s)#(\p{L}[\p{L}\p{N}_&-]*)[,;]?(?=\s|$)/gu, (_, before, tag) => { tags.push(tag); return before })
  return tags.length && text.trim() ? { text: text.replace(/\s+/g, ' ').trim(), tags } : { text: raw, tags: [] }
}

/** Erkennt einen Link im Eingabetext und trennt ihn vom Titel. */
export function parseInput(raw) {
  const s = raw.trim()
  const link = /\bhttps?:\/\/\S+/i.exec(s)?.[0]
  if (!link || link.length > 2000) return { title: s.slice(0, 500), link: '' }
  let title = s.replace(link, '').replace(/\s+/g, ' ').trim()
  if (!title) title = link.replace(/^https?:\/\/(www\.)?/i, '').replace(/[/?#].*$/, '')
  return { title: title.slice(0, 500), link }
}

export function normalizeLink(raw) {
  const s = raw.trim()
  if (!s) return ''
  if (/^(https?:\/\/|mailto:|tel:)\S+$/i.test(s)) return s
  if (/^[^\s@:/]+@[^\s@]+\.\w+$/.test(s)) return 'mailto:' + s
  return /^[^\s:/]+\.[^\s]+$/.test(s) ? 'https://' + s : null
}

export const isoDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Positionen für die grafische Baumansicht: Tiefe = Spalte, Blätter = Zeilen, Eltern mittig. */
export function layoutTree(roots, childrenOf) {
  const nodes = []
  let row = 0
  const seen = new Set()
  const place = (t, depth, parent) => {
    seen.add(t.id)
    const node = { task: t, depth, parent, row: 0 }
    nodes.push(node)
    const kids = childrenOf(t).filter((c) => !seen.has(c.id)).map((c) => place(c, depth + 1, node))
    node.row = kids.length ? (kids[0].row + kids[kids.length - 1].row) / 2 : row++
    return node
  }
  for (const r of roots) { place(r, 0, null); row += 0.35 }
  return { nodes, rows: Math.max(0, row - 0.35), depth: nodes.reduce((m, n) => Math.max(m, n.depth + 1), 0) }
}
