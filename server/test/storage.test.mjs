import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../db.mjs'
import { createApp } from '../app.mjs'

// Im Umbrel-Container ist außer /data nichts beschreibbar, SQLite darf also keine Temp-Dateien brauchen.
test('Temporäre Daten bleiben im Arbeitsspeicher', () => {
  const db = openDb(':memory:')
  assert.equal(db.get('PRAGMA temp_store').temp_store, 2)
  db.close()
})

test('Bricht SQLite die ganze Übertragung ab, geht nichts verloren und der Grund wird genannt', async () => {
  const db = openDb(':memory:'), logged = []
  const server = createApp({ db, webDir: import.meta.dirname, setupCode: 'geheimer-code', log: { error: (...a) => logged.push(a.map(String).join(' ')) } })
  await new Promise((r) => server.listen(0, r))
  const post = async (path, body, token) => {
    const r = await fetch(`http://localhost:${server.address().port}${path}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) })
    return { status: r.status, ...(await r.json()) }
  }
  try {
    const { token } = await post('/api/setup', { name: 'Anna', password: 'passwort1', code: 'geheimer-code' })
    const listId = (await post('/api/sync', {}, token)).state.lists[0].id
    const create = (id, title) => ({ t: 'task.create', task: { id, listId, title, position: 1 } })
    await post('/api/sync', { ops: [create('alt000000001', 'Alt')] }, token)
    const ops = [create('neu000000001', 'Vorher'), { t: 'task.delete', ids: ['alt000000001'], batch: 'batch0000001' }, create('neu000000002', 'Nachher')]
    const titles = () => db.all('SELECT title FROM tasks WHERE deleted_at IS NULL ORDER BY title').map((t) => t.title).join()

    db.run("CREATE TRIGGER kaputt BEFORE UPDATE OF deleted_at ON tasks BEGIN SELECT RAISE(ROLLBACK, 'disk I/O error'); END")
    const bad = await post('/api/sync', { ops }, token)
    assert.equal(bad.status, 500)
    assert.match(bad.error, /disk I\/O error/)
    assert.match(logged.join('\n'), /disk I\/O error/)
    assert.equal(titles(), 'Alt', 'alles oder nichts')

    db.run('DROP TRIGGER kaputt')
    const good = await post('/api/sync', { ops }, token)
    assert.deepEqual([good.status, good.errors, titles()], [200, [], 'Nachher,Vorher'])
  } finally { server.closeAllConnections(); server.close(); db.close() }
})
