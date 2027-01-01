// Alle Änderungen an Listen und Aufgaben. Clients schicken Operationen mit selbst
// erzeugten IDs; ein erneutes Senden nach Verbindungsabbruch ist daher unschädlich.

export class OpError extends Error {}
const fail = (msg) => { throw new OpError(msg) }

const ID = /^[\w-]{8,64}$/
const COLOR = /^[a-z]{3,12}$/
const LINK = /^(https?:\/\/|mailto:|tel:)\S+$/i

const id = (v) => (typeof v === 'string' && ID.test(v) ? v : fail('Ungültige ID'))
const idOrNull = (v) => (v == null ? null : id(v))
const text = (v, max, name, required) => {
  if (typeof v !== 'string') fail(`${name} fehlt`)
  const s = required ? v.trim() : v
  if (required && !s) fail(`${name} fehlt`)
  if (s.length > max) fail(`${name} ist zu lang`)
  return s
}
const num = (v) => (Number.isFinite(v) ? v : fail('Ungültige Position'))
const bool = (v) => (v ? 1 : 0)
const color = (v) => (COLOR.test(v) ? v : fail('Ungültige Farbe'))

const tags = (v) => {
  if (!Array.isArray(v) || v.length > 20) fail('Ungültige Tags')
  const byKey = new Map() // Groß- und Kleinschreibung unterscheidet keine Tags
  for (const t of v.map((x) => text(x, 40, 'Tag', true))) if (!byKey.has(t.toLowerCase())) byKey.set(t.toLowerCase(), t)
  return JSON.stringify([...byKey.values()])
}

const TASK_FIELDS = {
  title: ['title', (v) => text(v, 500, 'Titel', true)],
  note: ['note', (v) => text(v, 20000, 'Notiz')],
  link: ['link', (v) => (v === '' || (typeof v === 'string' && v.length <= 2000 && LINK.test(v)) ? v : fail('Ungültiger Link'))],
  important: ['important', bool],
  due: ['due', (v) => (v == null ? null : /^\d{4}-\d\d-\d\d$/.test(v) ? v : fail('Ungültiges Datum'))],
  tags: ['tags', tags],
  position: ['position', num],
  listId: ['list_id', id],
  parentId: ['parent_id', idOrNull],
  afterId: ['after_id', idOrNull],
}

const member = (db, userId, listId) =>
  db.get('SELECT 1 FROM members WHERE list_id=? AND user_id=?', listId, userId) || fail('Kein Zugriff auf diese Liste')
const owned = (db, userId, listId) =>
  db.get('SELECT 1 FROM lists WHERE id=? AND owner_id=?', listId, userId) || fail('Das darf nur der Eigentümer der Liste')
const getTask = (db, taskId) => db.get('SELECT * FROM tasks WHERE id=? AND deleted_at IS NULL', taskId)

function reaches(db, column, from, target) {
  const seen = new Set()
  for (let cur = from; cur && !seen.has(cur); ) {
    if (cur === target) return true
    seen.add(cur)
    cur = db.get(`SELECT ${column} AS n FROM tasks WHERE id=?`, cur)?.n
  }
  return false
}

// Verweise prüfen, damit gleichzeitige Änderungen keine Kreise erzeugen können.
function checkRelations(db, taskId, listId, f) {
  if (f.parentId) {
    const p = getTask(db, f.parentId)
    if (!p || p.list_id !== listId) fail('Übergeordnete Aufgabe nicht gefunden')
    if (reaches(db, 'parent_id', f.parentId, taskId)) fail('Eine Aufgabe kann nicht unter sich selbst liegen')
  }
  if (f.afterId) {
    const a = getTask(db, f.afterId)
    if (!a || a.list_id !== listId) fail('Vorgänger nicht gefunden')
    if (reaches(db, 'after_id', f.afterId, taskId)) fail('Die Kette würde einen Kreis bilden')
    if (reaches(db, 'parent_id', f.afterId, taskId) || reaches(db, 'parent_id', taskId, f.afterId))
      fail('Haupt- und Unteraufgabe können nicht verkettet werden')
  }
}

const nextPosition = (db, userId) =>
  db.get('SELECT COALESCE(MAX(position),0)+1 AS p FROM members WHERE user_id=?', userId).p

export function createList(db, userId, l) {
  const exists = db.get('SELECT 1 FROM lists WHERE id=?', id(l.id))
  if (exists) return
  db.run('INSERT INTO lists (id,name,color,icon,owner_id,created_at) VALUES (?,?,?,?,?,?)',
    l.id, text(l.name, 100, 'Name', true), color(l.color), text(l.icon ?? '', 16, 'Symbol'), userId, Date.now())
  db.run('INSERT INTO members (list_id,user_id,position) VALUES (?,?,?)', l.id, userId, nextPosition(db, userId))
}

const HANDLERS = {
  'notify.update': (db, u, op) => { db.run('UPDATE users SET notify=? WHERE id=?', Number.isInteger(op.mask) ? op.mask & 7 : fail('Ungültige Auswahl'), u) },
  'list.create': (db, u, op) => createList(db, u, op.list),
  'list.update'(db, u, op) {
    member(db, u, op.id)
    const f = op.fields ?? {}
    if ('name' in f) db.run('UPDATE lists SET name=? WHERE id=?', text(f.name, 100, 'Name', true), op.id)
    if ('color' in f) db.run('UPDATE lists SET color=? WHERE id=?', color(f.color), op.id)
    if ('icon' in f) db.run('UPDATE lists SET icon=? WHERE id=?', text(f.icon, 16, 'Symbol'), op.id)
    if ('muted' in f) db.run('UPDATE members SET muted=? WHERE list_id=? AND user_id=?', bool(f.muted), op.id, u)
    if ('group' in f) db.run('UPDATE members SET grp=? WHERE list_id=? AND user_id=?', text(f.group, 100, 'Gruppe').trim(), op.id, u)
    if ('position' in f) db.run('UPDATE members SET position=? WHERE list_id=? AND user_id=?', num(f.position), op.id, u)
  },
  'list.delete'(db, u, op) {
    if (!db.get('SELECT 1 FROM lists WHERE id=?', id(op.id))) return
    owned(db, u, op.id)
    db.run('DELETE FROM lists WHERE id=?', op.id)
  },
  'list.share'(db, u, op) {
    member(db, u, op.id)
    const owner = db.get('SELECT owner_id FROM lists WHERE id=?', op.id).owner_id
    // Eigentümer verwalten Mitglieder, alle anderen dürfen nur sich selbst entfernen.
    if (owner !== u && !(op.userId === u && !op.on)) fail('Das darf nur der Eigentümer der Liste')
    if (op.userId === owner) fail('Der Eigentümer gehört immer zur Liste')
    if (op.on) {
      if (!db.get('SELECT 1 FROM users WHERE id=?', id(op.userId))) fail('Benutzer nicht gefunden')
      db.run('INSERT OR IGNORE INTO members (list_id,user_id,position) VALUES (?,?,?)', op.id, op.userId, nextPosition(db, op.userId))
    } else db.run('DELETE FROM members WHERE list_id=? AND user_id=?', op.id, id(op.userId))
  },
  'task.create'(db, u, op) {
    const t = op.task ?? {}
    if (db.get('SELECT 1 FROM tasks WHERE id=?', id(t.id))) return
    member(db, u, id(t.listId))
    checkRelations(db, t.id, t.listId, t)
    db.run(`INSERT INTO tasks (id,list_id,parent_id,after_id,title,note,link,important,due,tags,position,created_by,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      t.id, t.listId, idOrNull(t.parentId), idOrNull(t.afterId), TASK_FIELDS.title[1](t.title),
      TASK_FIELDS.note[1](t.note ?? ''), TASK_FIELDS.link[1](t.link ?? ''), bool(t.important),
      TASK_FIELDS.due[1](t.due), tags(t.tags ?? []), num(t.position), u, Date.now())
    return { type: 'created', listId: t.listId, taskId: t.id }
  },
  'task.update'(db, u, op) {
    const t = getTask(db, id(op.id)) || fail('Die Aufgabe wurde inzwischen gelöscht')
    member(db, u, t.list_id)
    const f = op.fields ?? {}
    if (f.listId && f.listId !== t.list_id) member(db, u, id(f.listId))
    checkRelations(db, t.id, f.listId ?? t.list_id, f)
    for (const [key, [column, parse]] of Object.entries(TASK_FIELDS))
      if (key in f) db.run(`UPDATE tasks SET ${column}=? WHERE id=?`, parse(f[key]), t.id)
    if ('done' in f && !!f.done !== (t.done_at != null)) {
      db.run('UPDATE tasks SET done_at=?, done_by=? WHERE id=?', f.done ? Date.now() : null, f.done ? u : null, t.id)
      return { type: 'done', listId: f.listId ?? t.list_id, taskId: t.id, was: !f.done }
    }
  },
  'task.delete'(db, u, op) {
    if (!Array.isArray(op.ids)) fail('Ungültige Anfrage')
    for (const taskId of op.ids) {
      const t = getTask(db, id(taskId))
      if (!t) continue
      member(db, u, t.list_id)
      db.run(`WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT t.id FROM tasks t JOIN sub ON t.parent_id=sub.id)
        UPDATE tasks SET deleted_at=?, deleted_batch=? WHERE deleted_at IS NULL AND id IN (SELECT id FROM sub)`,
        t.id, Date.now(), id(op.batch))
    }
  },
  'task.restore'(db, u, op) {
    for (const { list_id } of db.all('SELECT DISTINCT list_id FROM tasks WHERE deleted_batch=?', id(op.batch))) member(db, u, list_id)
    db.run('UPDATE tasks SET deleted_at=NULL, deleted_batch=NULL WHERE deleted_batch=?', op.batch)
  },
}

/** Führt eine Operation aus und liefert das Ereignis für Benachrichtigungen, falls es eines gibt. */
export function applyOp(db, userId, op) {
  const handler = Object.hasOwn(HANDLERS, op?.t) ? HANDLERS[op.t] : fail('Unbekannte Operation')
  return db.savepoint(() => handler(db, userId, op))
}

export function snapshot(db, userId) {
  const members = new Map()
  for (const m of db.all('SELECT list_id,user_id FROM members')) {
    if (!members.has(m.list_id)) members.set(m.list_id, [])
    members.get(m.list_id).push(m.user_id)
  }
  return {
    me: userId,
    notify: db.get('SELECT notify FROM users WHERE id=?', userId).notify,
    users: db.all('SELECT id,name,color,admin,password IS NULL AS pending FROM users ORDER BY created_at')
      .map((u) => ({ ...u, admin: !!u.admin, pending: !!u.pending })),
    lists: db.all(`SELECT l.*, m.position, m.muted, m.grp FROM lists l JOIN members m ON m.list_id=l.id
      WHERE m.user_id=? ORDER BY m.position`, userId)
      .map((l) => ({ id: l.id, name: l.name, color: l.color, icon: l.icon, ownerId: l.owner_id, position: l.position, muted: !!l.muted, group: l.grp, members: members.get(l.id) })),
    tasks: db.all(`SELECT t.* FROM tasks t JOIN members m ON m.list_id=t.list_id
      WHERE m.user_id=? AND t.deleted_at IS NULL`, userId)
      .map((t) => ({
        id: t.id, listId: t.list_id, parentId: t.parent_id, afterId: t.after_id, title: t.title, note: t.note, link: t.link,
        important: !!t.important, due: t.due, tags: JSON.parse(t.tags), position: t.position, done: t.done_at != null, doneAt: t.done_at, doneBy: t.done_by,
        createdBy: t.created_by, createdAt: t.created_at,
      })),
  }
}
