import test from 'node:test'
import assert from 'node:assert/strict'
import { chunks, importOps, readExport } from '../../web/src/mstodo.js'
import { reduce } from '../../web/src/model.js'
import { openDb } from '../db.mjs'
import { applyOp, snapshot } from '../ops.mjs'

process.env.TZ = 'Europe/Berlin'
const due = (dateTime, timeZone = 'UTC') => ({ dateTime, timeZone })
const task = (id, o = {}) => ({ id, title: id, status: 'notStarted', importance: 'normal', createdDateTime: '2026-01-01T00:00:00Z', body: { content: '', contentType: 'text' }, checklistItems: [], ...o })
const file = (...lists) => JSON.stringify({ format: 'haekchen-mstodo', lists })
const EXAMPLE = file({
  list: { id: 'L1', displayName: '🛒 Einkauf', isShared: true, wellknownListName: 'none' },
  pages: [{ value: [
    task('b', { title: 'Milch #LIDL', createdDateTime: '2026-02-01T00:00:00Z', categories: ['Wocheneinkauf', 'lidl'], importance: 'high', dueDateTime: due('2027-01-04T23:00:00.0000000') }),
    task('a', { title: 'Regal https://moebel.example/regal', createdDateTime: '2026-01-02T00:00:00Z', dueDateTime: due('2027-07-05T00:00:00.0000000'), isReminderOn: true, recurrence: {},
      checklistItems: [{ displayName: 'Zweitens', isChecked: false, createdDateTime: '2026-01-02T02:00:00Z' }, { displayName: 'Erstens', isChecked: true, createdDateTime: '2026-01-02T01:00:00Z' }] }),
  ] }, { value: [
    task('c', { title: 'Fertig', createdDateTime: '2026-03-01T00:00:00Z', status: 'completed', checklistItems: undefined, body: { content: '<html><head><style>p{}</style></head><body><p>Gr&uuml;&szlig;e &amp;</p>\r\n<div>Zeile&#160;2</div></body></html>', contentType: 'html' } }),
  ] }],
  steps: [{ task: 'c', page: { value: [{ displayName: 'Nachgeladen', isChecked: false }] } }],
}, { list: { id: 'L2', displayName: 'Flagged Emails', wellknownListName: 'flaggedEmails' }, pages: [{ value: [] }], steps: [] })

function store(ops) {
  const db = openDb(':memory:')
  db.run("INSERT INTO users (id,name,color,created_at) VALUES ('u','Anna','blue',1)")
  for (const op of ops) applyOp(db, 'u', op)
  const s = snapshot(db, 'u')
  db.close()
  return s
}

test('Übersicht des Exports, fremde Dateien werden abgelehnt', () => {
  const [l, f] = readExport('\uFEFF' + EXAMPLE)
  assert.deepEqual([l.open, l.done, l.shared, l.lost, f.flagged], [2, 1, true, { recurring: 1, reminders: 1, files: 0 }, true])
  for (const s of ['{}', 'kein json', '[1]', 'null']) assert.throws(() => readExport(s), /keine Exportdatei/)
})

test('Import landet vollständig in der Datenbank', () => {
  const { ops } = importOps(readExport(EXAMPLE)[0], { color: 'green' })
  const s = store(ops)
  assert.deepEqual([s.lists[0].name, s.lists[0].icon, s.lists[0].members], ['Einkauf', '🛒', ['u']])
  const by = Object.fromEntries(s.tasks.map((t) => [t.title, t]))
  assert.deepEqual(s.tasks.filter((t) => !t.parentId).sort((a, b) => a.position - b.position).map((t) => t.title), ['Regal', 'Milch', 'Fertig'])
  assert.deepEqual([by.Milch.tags, by.Milch.important, by.Milch.due], [['LIDL', 'Wocheneinkauf'], true, '2027-01-05'])
  assert.deepEqual([by.Regal.link, by.Regal.due, by.Regal.done], ['https://moebel.example/regal', '2027-07-05', false])
  assert.deepEqual([by.Erstens.parentId, by.Erstens.done, by.Erstens.position, by.Zweitens.done, by.Zweitens.position], [by.Regal.id, true, 1, false, 2])
  assert.deepEqual([by.Fertig.done, by.Fertig.note, by.Nachgeladen.done, by.Nachgeladen.parentId], [true, 'Grüße &\nZeile\u00a02'.replace('\u00a0', String.fromCodePoint(160)), true, by.Fertig.id])
  assert.equal(ops.reduce(reduce, { me: 'u', users: [], lists: [], tasks: [] }).tasks.length, 6)
})

test('Erledigte weglassen, wiederholtes Senden legt nichts doppelt an, Aufteilung', () => {
  const src = readExport(EXAMPLE)[0]
  assert.equal(store(importOps(src, { color: 'red', withDone: false }).ops).tasks.length, 4)
  const { ops } = importOps(src, { color: 'red' })
  assert.equal(store([...ops, ...ops]).tasks.length, 6)
  assert.deepEqual(chunks(ops, 4).flat(), ops)
  assert.ok(chunks(ops, 4).every((c) => c.length <= 4) && chunks(ops, 100, 300).length > 3)
})

test('Randfälle: lange Titel, fehlende Felder, zu lange Notizen', () => {
  const src = readExport(file({ list: { id: 'x', displayName: 'n'.repeat(200) }, pages: [{ value: [{ id: '1' }, task('2', { title: 'x'.repeat(600) }), task('3', { body: { content: 'y'.repeat(30000) }, categories: ['z'.repeat(80)] }), task('4', { title: '#nurtag' })] }] }))[0]
  const s = store(importOps(src, { color: 'blue' }).ops)
  assert.equal(s.tasks.length, 4)
  assert.ok(s.tasks.some((t) => t.title === 'Ohne Titel') && s.tasks.some((t) => t.title === '#nurtag') && s.tasks.some((t) => t.title.length === 500 && t.note.startsWith('x'.repeat(600))))
})
