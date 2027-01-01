import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT,
  admin INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS codes (
  code_hash TEXT PRIMARY KEY, kind TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lists (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position REAL NOT NULL, PRIMARY KEY (list_id, user_id)
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  parent_id TEXT, after_id TEXT,
  title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
  important INTEGER NOT NULL DEFAULT 0, due TEXT, position REAL NOT NULL,
  done_at INTEGER, done_by TEXT, created_by TEXT, created_at INTEGER NOT NULL,
  deleted_at INTEGER, deleted_batch TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_devices (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, fid TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  list_id TEXT REFERENCES lists(id) ON DELETE CASCADE, task_id TEXT,
  title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, id);
CREATE INDEX IF NOT EXISTS tasks_after ON tasks(after_id);
CREATE INDEX IF NOT EXISTS tasks_list ON tasks(list_id);
CREATE INDEX IF NOT EXISTS tasks_parent ON tasks(parent_id);
CREATE INDEX IF NOT EXISTS tasks_batch ON tasks(deleted_batch);
`

const TRASH_DAYS = 30

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const raw = new DatabaseSync(file)
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA temp_store=MEMORY;')
  raw.exec(SCHEMA)
  const version = raw.prepare('PRAGMA user_version').get().user_version
  if (version < 2) {
    // 2: Benachrichtigungen. notify ist eine Bitmaske: 1 eingetragen, 2 erledigt, 4 reaktiviert.
    raw.exec(`BEGIN;
      ALTER TABLE users ADD COLUMN notify INTEGER NOT NULL DEFAULT 7;
      ALTER TABLE members ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version=2;
      COMMIT;`)
  }
  if (version < 3) {
    // 3: Tags als JSON-Liste direkt an der Aufgabe.
    raw.exec(`BEGIN;
      ALTER TABLE tasks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
      PRAGMA user_version=3;
      COMMIT;`)
  }
  if (version < 4) {
    // 4: Listengruppen. Jeder ordnet seine Listen selbst, deshalb steht der Gruppenname bei der Mitgliedschaft.
    raw.exec(`BEGIN;
      ALTER TABLE members ADD COLUMN grp TEXT NOT NULL DEFAULT '';
      PRAGMA user_version=4;
      COMMIT;`)
  }
  const cache = new Map()
  const stmt = (sql) => {
    if (!cache.has(sql)) cache.set(sql, raw.prepare(sql))
    return cache.get(sql)
  }
  return {
    get: (sql, ...p) => stmt(sql).get(...p),
    all: (sql, ...p) => stmt(sql).all(...p),
    run: (sql, ...p) => stmt(sql).run(...p),
    savepoint(fn) {
      raw.exec('SAVEPOINT sp')
      try {
        const r = fn()
        raw.exec('RELEASE sp')
        return r
      } catch (e) {
        // Bei schweren Fehlern hat SQLite schon alles zurückgerollt, dann gibt es den Sicherungspunkt nicht mehr.
        if (raw.isTransaction) raw.exec('ROLLBACK TO sp; RELEASE sp')
        throw e
      }
    },
    inTransaction: () => raw.isTransaction,
    cleanup() {
      const now = Date.now()
      stmt('DELETE FROM tasks WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(now - TRASH_DAYS * 864e5)
      stmt('DELETE FROM notifications WHERE created_at < ?').run(now - 7 * 864e5)
      stmt('DELETE FROM codes WHERE expires_at < ?').run(now)
    },
    close: () => raw.close(),
  }
}
