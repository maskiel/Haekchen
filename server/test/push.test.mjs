import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../db.mjs'
import { createApp } from '../app.mjs'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const google = { project_info: { project_id: 'test-projekt', project_number: '123' }, client: [{ client_info: { mobilesdk_app_id: '1:123:android:abc', android_client_info: { package_name: 'de.haekchen.app' } }, api_key: [{ current_key: 'KEY' }] }] }
const service = { type: 'service_account', project_id: 'test-projekt', private_key: privateKey, private_key_id: 'k1', client_email: 'x@test-projekt.iam.gserviceaccount.com' }

// Nachbau der beiden Google-Endpunkte
const sent = []
let answer = () => ({ status: 200, body: { name: 'ok' } })
const request = async (url, o) => {
  if (url === 'https://oauth2.googleapis.com/token') {
    const [h, p, s] = o.body.get('assertion').split('.')
    const valid = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url')
    return Response.json(valid ? { access_token: 'AT', expires_in: 3600 } : { error: 'invalid_grant' }, { status: valid ? 200 : 400 })
  }
  const message = JSON.parse(o.body).message
  sent.push({ url, message, auth: o.headers.Authorization, raw: o.body })
  const a = answer(message)
  return Response.json(a.body, { status: a.status })
}

let server, base, anna, ben, benPhone, listId, benId
const db = openDb(':memory:')
const id = (s) => s.replace(/\W/g, '_').padEnd(12, '0')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function call(method, path, token, body) {
  const r = await fetch(base + path, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })
  return { status: r.status, ...(await r.json()) }
}
const sync = (t, ...ops) => call('POST', '/api/sync', t, { ops })
const add = (i, o) => ({ t: 'task.create', task: { id: id(i), listId, title: i, position: 1, ...o } })
const done = (i, d = true) => ({ t: 'task.update', id: id(i), fields: { done: d } })
let cursor = 0
async function news(token = benPhone) {
  await wait(90)
  const { items } = await call('POST', '/api/notifications', token, { after: cursor })
  if (items.length) cursor = items.at(-1).id
  return items
}

before(async () => {
  server = createApp({ db, webDir: import.meta.dirname, setupCode: 'c', log: { error() {} }, pushOptions: { request, delay: 40, maxDelay: 200, retryDelay: 1 } })
  await new Promise((r) => server.listen(0, r))
  base = `http://localhost:${server.address().port}`
  anna = (await call('POST', '/api/setup', null, { code: 'c', name: 'Anna', password: 'passwort1' })).token
  const inv = await call('POST', '/api/users', anna, { name: 'Ben' })
  benId = inv.id
  ben = (await call('POST', '/api/redeem', null, { code: inv.code, password: 'passwort2' })).token
  benPhone = (await call('POST', '/api/redeem', null, { code: (await call('POST', '/api/pair-code', ben)).code })).token
  listId = (await sync(anna)).state.lists[0].id
  await sync(anna, { t: 'list.share', id: listId, userId: benId, on: true })
})
after(() => { server.closeAllConnections(); server.close() })

test('Einrichtung nur durch Administrator und mit passenden Dateien', async () => {
  assert.equal((await call('POST', '/api/push/setup', ben, { files: [google, service] })).status, 403)
  assert.equal((await call('POST', '/api/push', benPhone, { fid: 'geraet-ben-1' })).status, 400)
  for (const files of [[google], [service], [google, { ...service, project_id: 'anderes' }], [google, { ...service, private_key: 'x' }], [{ ...google, client: [] }, service], [{}, service]])
    assert.equal((await call('POST', '/api/push/setup', anna, { files })).status, 400)
  const foreign = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  assert.match((await call('POST', '/api/push/setup', anna, { files: [google, { ...service, private_key: foreign.privateKey }] })).error, /lehnt/)
  assert.equal((await call('POST', '/api/push/setup', anna, { files: [service, google] })).status, 200)
  const s = JSON.stringify((await sync(ben)).state)
  assert.match(s, /1:123:android:abc/)
  assert.ok(!s.includes('PRIVATE') && !s.includes('gserviceaccount'))
  assert.equal((await call('POST', '/api/push', benPhone, { fid: 'geraet-ben-1' })).status, 200)
})

test('Neue Aufgaben gebündelt, Google sieht keinen Inhalt', async () => {
  await sync(anna, add('Streng geheim'))
  await sync(anna, add('Zweite'))
  const [n, ...rest] = await news()
  assert.equal(rest.length, 0)
  assert.equal(n.body, 'Anna hat 2 Aufgaben eingetragen: Streng geheim, Zweite')
  assert.equal(n.title, 'Aufgaben')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].message.fid, 'geraet-ben-1')
  assert.equal(sent[0].message.android.priority, 'HIGH')
  assert.equal(sent[0].auth, 'Bearer AT')
  assert.ok(!/geheim|Anna|Aufgaben/.test(sent[0].raw))
})

test('Erledigen nennt die Folgeaufgabe, Unteraufgaben werden zusammengefasst', async () => {
  await sync(anna, add('Haupt'), add('Unter', { parentId: id('Haupt') }), add('Danach', { afterId: id('Haupt') }))
  await news()
  await sync(anna, done('Haupt'), done('Unter'))
  const [n] = await news()
  assert.equal(n.body, 'Anna hat „Haupt“ erledigt\nJetzt dran: „Danach“')
  assert.equal(n.taskId, id('Danach'))
  await sync(anna, done('Unter', false), done('Haupt', false))
  assert.equal((await news())[0].body, 'Anna hat „Unter“ wieder aktiviert')
})

test('Rückgängig und eigene Änderungen melden nichts', async () => {
  const count = sent.length
  await sync(anna, done('Zweite'))
  await sync(anna, done('Zweite', false))
  await sync(ben, done('Zweite'))
  assert.equal((await news()).length, 0)
  assert.equal(sent.length, count)
})

test('Auslöser abwählen, Liste stummschalten, private Listen', async () => {
  await sync(ben, { t: 'notify.update', mask: 2 })
  await sync(anna, add('Still'))
  assert.equal((await news()).length, 0)
  await sync(anna, done('Still'))
  assert.equal((await news()).length, 1)
  await sync(ben, { t: 'notify.update', mask: 7 }, { t: 'list.update', id: listId, fields: { muted: true } })
  assert.equal((await sync(anna)).state.lists[0].muted, false)
  await sync(anna, done('Still', false))
  assert.equal((await news()).length, 0)
  await sync(ben, { t: 'list.update', id: listId, fields: { muted: false } })
})

test('Google-Fehler: wiederholen, tote Registrierung entfernen, Test meldet Ursache', async () => {
  let n = 0
  answer = () => (++n < 3 ? { status: 503, body: {} } : { status: 200, body: {} })
  assert.equal((await call('POST', '/api/push/test', benPhone)).status, 200)
  assert.equal(n, 3)
  assert.equal((await news()).length, 1)
  answer = () => ({ status: 404, body: { error: { details: [{ errorCode: 'UNREGISTERED' }] } } })
  assert.match((await call('POST', '/api/push/test', benPhone)).error, /nicht mehr registriert/)
  assert.match((await call('POST', '/api/push/test', benPhone)).error, /noch nicht/)
  assert.match((await call('GET', '/api/push/status', anna)).error, /registriert/)
  answer = () => ({ status: 200, body: {} })
})

test('Nach Entzug der Freigabe sind alte Meldungen nicht mehr abrufbar, Abmelden entfernt das Gerät', async () => {
  await call('POST', '/api/push', benPhone, { fid: 'geraet-ben-2' })
  const mark = cursor
  await sync(anna, add('Spät'))
  await wait(90)
  await sync(anna, { t: 'list.share', id: listId, userId: benId, on: false })
  assert.ok(!(await call('POST', '/api/notifications', benPhone, { after: mark })).items.some((i) => i.listId))
  await call('POST', '/api/logout', benPhone, {})
  assert.equal(db.get('SELECT COUNT(*) AS n FROM push_devices').n, 0)
})

test('Datenbank aus Version 1.0.0 wird ohne Datenverlust erweitert', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hk-'))
  const file = join(dir, 'alt.db')
  const old = new DatabaseSync(file)
  old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT, admin INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '', owner_id TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE members (list_id TEXT NOT NULL, user_id TEXT NOT NULL, position REAL NOT NULL, PRIMARY KEY (list_id, user_id));
    CREATE TABLE tasks (id TEXT PRIMARY KEY, list_id TEXT NOT NULL, parent_id TEXT, after_id TEXT, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', important INTEGER NOT NULL DEFAULT 0, due TEXT, position REAL NOT NULL, done_at INTEGER, done_by TEXT, created_by TEXT, created_at INTEGER NOT NULL, deleted_at INTEGER, deleted_batch TEXT);
    INSERT INTO users VALUES ('u1','Anna','x',1,'blue',1); INSERT INTO lists VALUES ('l1','Alt','blue','','u1',1); INSERT INTO members VALUES ('l1','u1',1); INSERT INTO tasks (id,list_id,title,position,created_at) VALUES ('t1','l1','Altaufgabe',1,1); PRAGMA user_version=1`)
  old.close()
  for (let i = 0; i < 2; i++) {
    const d = openDb(file)
    assert.deepEqual({ ...d.get('SELECT name,notify,muted,grp FROM users JOIN members ON user_id=users.id') }, { name: 'Anna', notify: 7, muted: 0, grp: '' })
    assert.deepEqual({ ...d.get('SELECT title,tags FROM tasks') }, { title: 'Altaufgabe', tags: '[]' })
    d.close()
  }
  rmSync(dir, { recursive: true })
})
