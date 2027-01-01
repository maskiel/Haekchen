import test from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../../web/src/model.js'

const T = (id, o = {}) => ({ id, listId: 'L', parentId: null, afterId: null, title: id, done: false, position: 1, createdAt: 1, ...o })
const run = (tasks, ops) => ops.reduce(m.reduce, { me: 'u', users: [], lists: [], tasks })
const get = (s, id) => s.tasks.find((t) => t.id === id)

test('Nachfolger erscheint erst nach dem Abhaken des Vorgängers', () => {
  const tasks = [T('a'), T('b', { afterId: 'a' }), T('c', { afterId: 'b' }), T('b1', { parentId: 'b' })]
  let ix = m.indexTasks(tasks)
  assert.deepEqual(tasks.map((t) => m.isHidden(ix, t)), [false, true, true, true])
  const s = run(tasks, m.setDone(ix, tasks[0], true).ops)
  ix = m.indexTasks(s.tasks)
  assert.deepEqual(s.tasks.map((t) => m.isHidden(ix, t)), [false, false, true, false])
})

test('Abhaken wirkt nach unten, Reaktivieren nach oben, beides umkehrbar', () => {
  const tasks = [T('p'), T('k1', { parentId: 'p', done: true }), T('k2', { parentId: 'p' })]
  const { ops, undo } = m.setDone(m.indexTasks(tasks), tasks[0], true)
  const s = run(tasks, ops)
  assert.ok(s.tasks.every((t) => t.done))
  assert.deepEqual(run(s.tasks, undo).tasks.map((t) => t.done), [false, true, false])
  const back = run(s.tasks, m.setDone(m.indexTasks(s.tasks), get(s, 'k2'), false).ops)
  assert.deepEqual(back.tasks.map((t) => t.done), [false, true, false])
})

test('Löschen schließt die Kette, Rückgängig stellt alles wieder her', () => {
  const tasks = [T('a'), T('b', { afterId: 'a' }), T('b1', { parentId: 'b' }), T('c', { afterId: 'b' })]
  const { ops, undo } = m.deleteTasks(m.indexTasks(tasks), ['b'])
  const s = run(tasks, ops)
  assert.deepEqual(s.tasks.map((t) => t.id), ['a', 'c'])
  assert.equal(get(s, 'c').afterId, 'a')
  const r = run(s.tasks, undo)
  assert.equal(r.tasks.length, 4)
  assert.equal(get(r, 'c').afterId, 'b')
})

test('Vorgänger-Auswahl verhindert Kreise und Verwandte', () => {
  const tasks = [T('a'), T('b', { afterId: 'a' }), T('p'), T('k', { parentId: 'p' }), T('x', { listId: 'M' })]
  const ix = m.indexTasks(tasks)
  assert.deepEqual(m.predecessorCandidates(ix, tasks[0], tasks).map((t) => t.id), ['p', 'k'])
  assert.deepEqual(m.predecessorCandidates(ix, tasks[2], tasks).map((t) => t.id), ['a', 'b'])
})

test('Verschieben nimmt Unteraufgaben mit und löst Ketten', () => {
  const tasks = [T('a'), T('b', { afterId: 'a' }), T('b1', { parentId: 'b' }), T('b2', { parentId: 'b', afterId: 'b1' }), T('c', { afterId: 'b' })]
  const s = run(tasks, m.moveToList(m.indexTasks(tasks), tasks[1], 'M', 5))
  assert.deepEqual(['b', 'b1', 'b2'].map((i) => get(s, i).listId), ['M', 'M', 'M'])
  assert.equal(get(s, 'b').afterId, null)
  assert.equal(get(s, 'b2').afterId, 'b1')
  assert.equal(get(s, 'c').afterId, 'a')
})

test('Links erkennen', () => {
  assert.deepEqual(m.parseInput('Lampe kaufen https://shop.de/x?a=1'), { title: 'Lampe kaufen', link: 'https://shop.de/x?a=1' })
  assert.deepEqual(m.parseInput('https://www.heise.de/news'), { title: 'heise.de', link: 'https://www.heise.de/news' })
  assert.equal(m.normalizeLink('heise.de/x'), 'https://heise.de/x')
  assert.equal(m.normalizeLink('javascript:alert(1)'), null)
  assert.equal(m.normalizeLink('nur text'), null)
})

test('Baumlayout setzt Eltern mittig und übersteht Kreise', () => {
  const tasks = [T('p'), T('k1', { parentId: 'p' }), T('k2', { parentId: 'p', position: 2 })]
  const ix = m.indexTasks(tasks)
  const l = m.layoutTree(ix.roots('L'), (t) => ix.children(t.id))
  assert.equal(l.nodes[0].row, 0.5)
  assert.equal(l.depth, 2)
  const loop = [T('x', { parentId: 'y', afterId: 'y' }), T('y', { parentId: 'x', afterId: 'x' })]
  const lx = m.indexTasks(loop)
  assert.equal(m.descendants(lx, 'x').length, 1)
  assert.equal(m.ancestors(lx, loop[0]).length, 1)
  assert.equal(m.chainAfter(lx, 'x').length, 1)
})

test('Tags aus der Eingabe lösen', () => {
  assert.deepEqual(m.parseTags('Milch #LIDL, #ALDI'), { text: 'Milch', tags: ['LIDL', 'ALDI'] })
  assert.deepEqual(m.parseTags('#dm Seife 2 Stück'), { text: 'Seife 2 Stück', tags: ['dm'] })
  for (const s of ['Platz #1', '#LIDL', 'C# lernen', 'https://x.de/a#teil']) assert.deepEqual(m.parseTags(s), { text: s, tags: [] })
  assert.deepEqual(m.cleanTags(['#lidl', ' Lidl ', 'dm  Markt', ''], ['LIDL']), ['LIDL', 'dm Markt'])
  assert.deepEqual(m.listTags([T('a', { tags: ['LIDL'] }), T('b', { tags: ['lidl', 'ALDI'] }), T('alt'), T('x', { listId: 'M', tags: ['Rewe'] })], 'L'), ['ALDI', 'LIDL'])
})

test('Tag-Filter: nur, ausblenden, ohne Tag, Vererbung im Baum', () => {
  const tasks = [T('milch', { tags: ['LIDL'] }), T('brot', { tags: ['ALDI'] }), T('eier', { tags: ['ALDI', 'Lidl'] }), T('salz'),
    T('grillen'), T('kohle', { parentId: 'grillen', tags: ['LIDL'] }), T('wurst', { parentId: 'grillen', tags: ['ALDI'] }),
    T('kuchen', { tags: ['ALDI'] }), T('mehl', { parentId: 'kuchen' }), T('fertig'), T('alt', { parentId: 'fertig', tags: ['LIDL'], done: true })]
  const ix = m.indexTasks(tasks)
  const shown = (f) => tasks.filter(m.tagFilter(ix, f, false)).map((t) => t.id).join(' ')
  assert.equal(shown({}), tasks.map((t) => t.id).join(' '))
  assert.equal(shown({ lidl: 1 }), 'milch eier grillen kohle alt')
  assert.equal(shown({ lidl: 1, '': 1 }), 'milch eier salz grillen kohle fertig alt')
  assert.equal(shown({ aldi: -1 }), 'milch salz grillen kohle fertig alt')
  assert.equal(shown({ lidl: 1, aldi: -1 }), 'milch grillen kohle alt')
  assert.equal(shown({ '': -1 }), 'milch brot eier grillen kohle wurst kuchen mehl alt')
})

test('Listengruppen: Reihenfolge und Verschieben', () => {
  const lists = [['a'], ['b', 'U'], ['c'], ['d', 'U'], ['e', 'U']].map(([id, group = ''], i) => ({ id, group, position: i + 1 }))
  const show = (ls) => m.sidebarEntries(ls).map((e) => e.list?.id ?? `${e.group}(${e.lists.map((l) => l.id).join('')})`).join(' ')
  const move = (what, dir) => show(m.moveEntry(lists, what, dir).reduce(m.reduce, { lists, tasks: [] }).lists)
  assert.equal(show(lists), 'a U(bde) c')
  assert.equal(move({ group: 'U' }, -1), 'U(bde) a c')
  assert.equal(move({ group: 'U' }, 1), 'a c U(bde)')
  assert.equal(move({ list: lists[2] }, -1), 'a c U(bde)')
  assert.equal(move({ list: lists[4] }, -1), 'a U(bed) c')
  assert.equal(move({ list: lists[1] }, -1), 'a U(bde) c')
  assert.equal(show([{ id: 'alt', position: 1 }]), 'alt')
})

test('Sortieren ändert nur die Anzeige', () => {
  const t = [T('Zucker', { due: '2027-02-01' }), T('äpfel'), T('Box 10', { due: '2027-01-05' }), T('Box 2', { due: '2027-02-01' })]
  const names = (mode) => m.sortTasks(t, mode).map((x) => x.title).join()
  assert.equal(names('title'), 'äpfel,Box 2,Box 10,Zucker')
  assert.equal(names('due'), 'Box 10,Zucker,Box 2,äpfel')
  assert.equal(names(undefined), 'Zucker,äpfel,Box 10,Box 2')
})

test('Links in Notizen', () => {
  assert.deepEqual(m.noteLinks('Siehe https://a.de/x?y=1, (www.b.de) und https://de.wikipedia.org/wiki/Ei_(Huhn).\nhttps://a.de/x?y=1 javascript:alert(1)'),
    ['https://a.de/x?y=1', 'https://www.b.de', 'https://de.wikipedia.org/wiki/Ei_(Huhn)'])
  assert.deepEqual(m.noteLinks('ohne Link'), [])
})
