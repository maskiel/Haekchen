import * as m from './model.js'
import { dispatch, showToast } from './store.js'

const withUndo = ({ ops, undo }, text) => { dispatch(ops); showToast(text, () => dispatch(undo)) }

export const patch = (id, fields) => dispatch([{ t: 'task.update', id, fields }])

export function toggle(ix, task) {
  const change = m.setDone(ix, task, !task.done)
  const subs = change.ops.length - 1
  const next = !task.done && ix.followers(task.id).find((f) => !f.done)
  dispatch(change.ops)
  if (!task.done) showToast(next ? `Erledigt. Weiter mit „${next.title}“` : subs ? `Erledigt, mit ${subs} ${subs === 1 ? 'Unteraufgabe' : 'Unteraufgaben'}` : 'Erledigt', () => dispatch(change.undo))
}

/** Wischen: sagt dazu, wie viele Unteraufgaben mit verschwinden. */
export function removeWithSubs(ix, task) {
  const n = m.descendants(ix, task.id).length
  remove(ix, [task.id], n ? `Gelöscht, mit ${n} ${n === 1 ? 'Unteraufgabe' : 'Unteraufgaben'}` : undefined)
}
export function remove(ix, ids, text = 'Aufgabe gelöscht') { withUndo(m.deleteTasks(ix, ids), text) }

const parse = (ix, listId, raw) => {
  const { text, tags } = m.parseTags(raw)
  return { ...m.parseInput(text), tags: m.cleanTags(tags, m.listTags(ix.byId.values(), listId)) }
}

/** Legt je Zeile eine Aufgabe an. tags gelten für Zeilen ohne eigene #Tags. */
export function addTasks(ix, raw, { listId, parentId = null, afterId = null, tags = [], hashtags = true, ...rest }) {
  const lines = raw.split(/\r?\n/).map((s) => s.replace(/^\s*(?:[-*•]\s+)?(?:\[[ x]?\]\s*)?/i, '').trim()).filter(Boolean)
  const kids = parentId ? ix.children(parentId) : ix.roots(listId)
  let position = m.endPosition(kids)
  // Läuft die Reihe bereits nacheinander ab, hängt sich die neue Unteraufgabe hinten an.
  let prev = afterId ?? (parentId && isSequence(kids) ? kids.at(-1).id : null)
  const sequential = !!prev
  const tasks = lines.map((line) => {
    const input = hashtags ? parse(ix, listId, line) : { ...m.parseInput(line), tags: [] }
    if (!input.tags.length) input.tags = tags
    const task = { id: m.newId(), listId, parentId, afterId: sequential ? prev : null, position: position++, ...rest, ...input }
    prev = task.id
    return task
  })
  const reopen = parentId ? [ix.byId.get(parentId), ...m.ancestors(ix, ix.byId.get(parentId))].filter((t) => t.done) : []
  dispatch([...tasks.map((task) => ({ t: 'task.create', task })), ...reopen.map((t) => ({ t: 'task.update', id: t.id, fields: { done: false } }))])
  if (tasks.length > 1) showToast(`${tasks.length} Aufgaben angelegt`, () => dispatch([{ t: 'task.delete', ids: tasks.map((t) => t.id), batch: m.newId() }]))
  return tasks
}

export const isSequence = (kids) => kids.length > 1 && kids.every((k, i) => i === 0 || k.afterId === kids[i - 1].id)

export function setSequence(ix, kids, on) {
  const ids = new Set(kids.map((k) => k.id))
  // Erst alle inneren Verweise lösen, damit beim Neuverketten kein Kreis entsteht.
  const ops = kids.filter((k) => ids.has(k.afterId)).map((k) => ({ t: 'task.update', id: k.id, fields: { afterId: null } }))
  if (on) kids.slice(1).forEach((k, i) => ops.push({ t: 'task.update', id: k.id, fields: { afterId: kids[i].id } }))
  dispatch(ops)
}

export function addFollower(ix, task, raw) {
  let last = task
  const seen = new Set([task.id])
  for (let f; (f = ix.followers(last.id).find((x) => !seen.has(x.id))); last = f) seen.add(f.id)
  const parentId = ix.byId.has(last.parentId) ? last.parentId : null
  dispatch([{ t: 'task.create', task: { id: m.newId(), listId: last.listId, parentId, afterId: last.id, position: m.positionAfter(ix, last), ...parse(ix, last.listId, raw) } }])
}

export function shift(ix, task, dir) {
  const s = m.siblings(ix, task).filter((t) => t.done === task.done)
  const i = s.findIndex((t) => t.id === task.id), j = i + dir
  if (j < 0 || j >= s.length) return
  const outer = s[j + dir]
  patch(task.id, { position: outer ? (s[j].position + outer.position) / 2 : s[j].position + dir })
}
