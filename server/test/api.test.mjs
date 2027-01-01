import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../db.mjs'
import { createApp } from '../app.mjs'

let server, base
const db = openDb(':memory:')
const id = (s) => s.padEnd(12, '0')
before(async () => {
  server = createApp({ db, webDir: import.meta.dirname, setupCode: 'geheimer-code', maxUsers: 3, log: { error() {} } })
  await new Promise((r) => server.listen(0, r))
  base = `http://localhost:${server.address().port}`
})
after(() => { server.closeAllConnections(); server.close() })

async function call(method, path, token, body) {
  const r = await fetch(base + path, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })
  return { status: r.status, ...(await r.json()) }
}
const sync = (token, ...ops) => call('POST', '/api/sync', token, { ops })
let anna, ben, listId, benId

test('Einrichtung nur mit Code und nur einmal', async () => {
  assert.equal((await call('GET', '/api/status')).needsSetup, true)
  const u = { name: 'Anna', password: 'passwort1' }
  assert.equal((await call('POST', '/api/setup', null, { ...u, code: 'falsch' })).status, 403)
  anna = (await call('POST', '/api/setup', null, { ...u, code: 'geheimer-code' })).token
  assert.ok(anna)
  assert.equal((await call('POST', '/api/setup', null, { name: 'X', password: 'passwort1', code: 'geheimer-code' })).status, 409)
})

test('Ohne gültiges Token gibt es keine Daten', async () => {
  for (const [m, p] of [['POST', '/api/sync'], ['GET', '/api/events'], ['GET', '/api/devices'], ['POST', '/api/users'], ['GET', '/api/quatsch']])
    assert.equal((await call(m, p, 'x'.repeat(43), m === 'POST' ? {} : undefined)).status, 401, p)
  assert.equal((await fetch(base + '/..%2fapp.mjs')).status, 404)
  assert.equal((await fetch(base + '/..%5capp.mjs')).status, 404)
})

test('Einladung einlösen, nur einmal gültig', async () => {
  const inv = await call('POST', '/api/users', anna, { name: 'Ben' })
  benId = inv.id
  assert.deepEqual(await call('POST', '/api/redeem', null, { code: inv.code }), { status: 200, needPassword: true, name: 'Ben' })
  ben = (await call('POST', '/api/redeem', null, { code: inv.code.toLowerCase(), password: 'passwort2' })).token
  assert.ok(ben)
  assert.equal((await call('POST', '/api/redeem', null, { code: inv.code, password: 'passwort3' })).status, 403)
  assert.equal((await call('POST', '/api/users', ben, { name: 'Eva' })).status, 403)
})

test('Listen sind privat, bis sie geteilt werden', async () => {
  listId = (await sync(anna)).state.lists[0].id
  await sync(anna, { t: 'task.create', task: { id: id('a'), listId, title: 'Streng geheim', position: 1 } })
  assert.equal((await sync(ben)).state.tasks.length, 0)
  const r = await sync(ben, { t: 'task.update', id: id('a'), fields: { title: 'x' } }, { t: 'list.share', id: listId, userId: benId, on: true },
    { t: 'task.delete', ids: [id('a')], batch: id('batch') }, { t: 'task.create', task: { id: id('b'), listId, title: 'x', position: 1 } })
  assert.equal(r.errors.length, 4)
  await sync(anna, { t: 'list.share', id: listId, userId: benId, on: true })
  const s = await sync(ben, { t: 'task.update', id: id('a'), fields: { done: true } })
  assert.equal(s.errors.length, 0)
  assert.equal(s.state.tasks[0].doneBy, benId)
  assert.equal((await sync(ben, { t: 'list.delete', id: listId })).errors.length, 1)
})

test('Ketten, Kreise, Löschen und Wiederherstellen', async () => {
  const mk = (i, o) => ({ t: 'task.create', task: { id: id(i), listId, title: i, position: 1, ...o } })
  let r = await sync(anna, mk('k1'), mk('k2', { afterId: id('k1') }), mk('u1', { parentId: id('k1') }), mk('k1'))
  assert.equal(r.errors.length, 0)
  r = await sync(anna, { t: 'task.update', id: id('k1'), fields: { afterId: id('k2') } }, { t: 'task.update', id: id('k1'), fields: { parentId: id('u1') } },
    { t: 'task.update', id: id('u1'), fields: { afterId: id('k1') } }, { t: 'task.update', id: id('k1'), fields: { link: 'javascript:alert(1)' } })
  assert.equal(r.errors.length, 4)
  r = await sync(anna, { t: 'task.delete', ids: [id('k1')], batch: id('b1') })
  assert.ok(!r.state.tasks.some((t) => t.id === id('u1')))
  r = await sync(anna, { t: 'task.restore', batch: id('b1') })
  assert.ok(r.state.tasks.some((t) => t.id === id('u1')))
})

test('Live-Benachrichtigung und Versionsabgleich', async () => {
  const ac = new AbortController()
  const r = await fetch(base + '/api/events', { headers: { Authorization: `Bearer ${ben}` }, signal: ac.signal })
  const reader = r.body.getReader()
  const next = async () => /data: (\S+)/.exec(new TextDecoder().decode((await reader.read()).value))[1]
  const v1 = await next()
  assert.equal((await call('POST', '/api/sync', ben, { version: v1 })).state, undefined)
  await sync(anna, { t: 'task.update', id: id('a'), fields: { done: false } })
  assert.notEqual(await next(), v1)
  ac.abort()
})

test('Gerätecode, Geräte abmelden, Passwort ändern', async () => {
  const { code } = await call('POST', '/api/pair-code', ben)
  const phone = (await call('POST', '/api/redeem', null, { code, device: 'Handy' })).token
  assert.equal((await sync(phone)).state.me, benId)
  assert.equal((await call('POST', '/api/password', ben, { old: 'falsch', password: 'neuespasswort' })).status, 403)
  assert.equal((await call('POST', '/api/password', ben, { old: 'passwort2', password: 'neuespasswort' })).status, 200)
  assert.equal((await sync(phone)).status, 401)
  assert.equal((await sync(ben)).status, 200)
})

test('Rateversuche werden gebremst, auch parallel', async () => {
  const tries = await Promise.all(Array.from({ length: 12 }, () => call('POST', '/api/login', null, { name: 'anna', password: 'falsch123' })))
  assert.ok(tries.filter((r) => r.status === 429).length >= 7)
  assert.equal((await call('POST', '/api/login', null, { name: 'Anna', password: 'passwort1' })).status, 429)
  assert.equal((await sync(anna)).status, 200)
})

test('Benutzergrenze und Löschen eines Benutzers', async () => {
  const eva = await call('POST', '/api/users', anna, { name: 'Eva' })
  assert.equal(eva.status, 200)
  assert.equal((await call('POST', '/api/users', anna, { name: 'Udo' })).status, 400)
  assert.equal((await call('DELETE', `/api/users/${eva.id}`, anna)).status, 200)
  assert.equal((await call('DELETE', `/api/users/${benId}`, anna)).status, 200)
  assert.equal((await sync(ben)).status, 401)
  assert.deepEqual((await sync(anna)).state.users.map((u) => u.name), ['Anna'])
})

test('Tags speichern, zusammenführen und prüfen', async () => {
  const L = id('tagliste'), t = id('tagaufgabe')
  const r = await sync(anna, { t: 'list.create', list: { id: L, name: 'Einkauf', color: 'blue' } },
    { t: 'task.create', task: { id: t, listId: L, title: 'Milch', position: 1, tags: ['LIDL', ' lidl', 'ALDI'] } })
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.state.tasks.find((x) => x.id === t).tags, ['LIDL', 'ALDI'])
  const bad = await sync(anna, { t: 'task.update', id: t, fields: { tags: 'LIDL' } }, { t: 'task.update', id: t, fields: { tags: ['x'.repeat(41)] } }, { t: 'task.update', id: t, fields: { tags: ['dm'] } })
  assert.equal(bad.errors.length, 2)
  assert.deepEqual(bad.state.tasks.find((x) => x.id === t).tags, ['dm'])
})

test('Listengruppen gelten nur für den eigenen Benutzer', async () => {
  const L = id('gruppenliste')
  const inv = await call('POST', '/api/users', anna, { name: 'Caro' })
  const caro = (await call('POST', '/api/redeem', null, { code: inv.code, password: 'passwort9' })).token
  const r = await sync(anna, { t: 'list.create', list: { id: L, name: 'Packliste', color: 'blue' } }, { t: 'list.share', id: L, userId: inv.id, on: true }, { t: 'list.update', id: L, fields: { group: ' Urlaub ' } })
  assert.deepEqual(r.errors, [])
  assert.equal(r.state.lists.find((l) => l.id === L).group, 'Urlaub')
  assert.equal((await sync(caro)).state.lists.find((l) => l.id === L).group, '')
  assert.equal((await sync(anna, { t: 'list.update', id: L, fields: { group: 'x'.repeat(101) } })).errors.length, 1)
})
