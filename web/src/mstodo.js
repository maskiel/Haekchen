// Wandelt den Export aus Microsoft To Do (mstodo-export.ps1) in Operationen für Häkchen um. Nur im Webinterface.
import { cleanTags, isoDate, newId, parseInput, parseTags } from './model.js'

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€' }
const entity = (all, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? all
  const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
}
const plain = (html) => html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').replace(/\s*\n\s*/g, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
  .replace(/<[^>]*>/g, '').replace(/&(#x?[\da-f]+|\w+);/gi, entity).replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

/** Microsoft liefert Mitternacht der eigenen Zeitzone oft umgerechnet in UTC, etwa 23:00 Uhr am Vortag. */
function dueDate(d) {
  const [, date, time] = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)/.exec(d?.dateTime ?? '') ?? []
  if (!date) return null
  return time === '00:00:00' || d.timeZone !== 'UTC' ? date : isoDate(new Date(`${date}T${time}Z`))
}

const byCreated = (a, b) => (a.createdDateTime ?? '').localeCompare(b.createdDateTime ?? '')
const isDone = (t) => t.status === 'completed'

/** Liest die Exportdatei und liefert eine Übersicht zum Auswählen. */
export function readExport(text) {
  let data
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { /* unten */ }
  if (data?.format !== 'haekchen-mstodo' || !Array.isArray(data.lists)) throw new Error('Das ist keine Exportdatei aus Microsoft To Do. Bitte microsoft-todo.json auswählen.')
  return data.lists.map(({ list, pages, steps }) => {
    const extra = new Map()
    for (const s of steps ?? []) extra.set(s.task, [...(extra.get(s.task) ?? []), ...(s.page.value ?? [])])
    const tasks = pages.flatMap((p) => p.value ?? []).map((t) => ({ ...t, checklistItems: t.checklistItems ?? extra.get(t.id) ?? [] })).sort(byCreated)
    const count = (f) => tasks.filter(f).length
    return {
      id: list.id, name: list.displayName?.trim() || 'Ohne Namen', tasks, open: count((t) => !isDone(t)), done: count(isDone),
      shared: !!list.isShared, flagged: list.wellknownListName === 'flaggedEmails',
      lost: { recurring: count((t) => t.recurrence && !isDone(t)), reminders: count((t) => t.isReminderOn && !isDone(t)), files: count((t) => t.hasAttachments) },
    }
  })
}

/** Erzeugt eine neue Liste samt Aufgaben und Schritten. */
export function importOps(source, { color, withDone = true }) {
  const listId = newId()
  // Ein Emoji am Anfang des Namens wird zum Listensymbol.
  const [, icon = '', rest] = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s*(.+)$/u.exec(source.name) ?? []
  const fits = icon.length <= 16
  const ops = [{ t: 'list.create', list: { id: listId, name: (rest && fits ? rest : source.name).slice(0, 100), color, icon: fits ? icon : '' } }]
  const finish = []
  const known = []
  let position = 1
  for (const t of source.tasks) {
    const done = isDone(t)
    if (done && !withDone) continue
    const full = (t.title ?? '').trim() || 'Ohne Titel'
    const { text, tags } = parseTags(full)
    const input = parseInput(text)
    const body = t.body?.content ?? ''
    let note = (t.body?.contentType === 'html' ? plain(body) : body.replace(/\r\n/g, '\n')).trim()
    if (text.length > 500) note = `${full}\n\n${note}`
    const mine = cleanTags([...tags, ...(t.categories ?? [])], known)
    known.push(...mine)
    const id = newId()
    ops.push({ t: 'task.create', task: { id, listId, parentId: null, afterId: null, position: position++, ...input, note: note.slice(0, 20000), tags: mine, important: t.importance === 'high', due: dueDate(t.dueDateTime) } })
    if (done) finish.push(id)
    ;[...t.checklistItems].sort(byCreated).forEach((s, i) => {
      const step = newId()
      ops.push({ t: 'task.create', task: { id: step, listId, parentId: id, afterId: null, position: i + 1, title: (s.displayName ?? '').trim().slice(0, 500) || 'Ohne Titel' } })
      if (done || s.isChecked) finish.push(step)
    })
  }
  for (const id of finish) ops.push({ t: 'task.update', id, fields: { done: true } })
  return { listId, ops }
}

/** Teilt große Importe auf, damit keine Anfrage zu groß wird. */
export function chunks(ops, maxCount = 1000, maxSize = 1e6) {
  const out = [[]]
  let size = 0
  for (const op of ops) {
    const n = JSON.stringify(op).length
    if (out.at(-1).length && (out.at(-1).length >= maxCount || size + n > maxSize)) { out.push([]); size = 0 }
    out.at(-1).push(op)
    size += n
  }
  return out
}
