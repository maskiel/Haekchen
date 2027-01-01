import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { openDb } from './db.mjs'
import { createApp } from './app.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const env = process.env
const dataDir = resolve(env.DATA_DIR ?? join(here, '..', 'data'))
const webDir = resolve(env.WEB_DIR ?? [join(here, 'web'), join(here, '..', 'web', 'dist')].find(existsSync) ?? join(here, 'web'))
const port = Number(env.PORT ?? 8080)

const db = openDb(join(dataDir, 'haekchen.db'))
db.cleanup()
setInterval(db.cleanup, 864e5).unref()

function loadSetupCode() {
  if (env.SETUP_CODE) return env.SETUP_CODE
  const file = join(dataDir, 'setup-code.txt')
  if (!existsSync(file)) writeFileSync(file, randomBytes(8).toString('hex'), { mode: 0o600 })
  return readFileSync(file, 'utf8').trim()
}
const setupCode = loadSetupCode()
const version = existsSync(join(here, 'version.txt')) ? readFileSync(join(here, 'version.txt'), 'utf8').trim() : 'dev'

const server = createApp({ db, webDir, setupCode, version, maxUsers: Number(env.MAX_USERS) || 5 })
server.listen(port, () => {
  console.log(`Häkchen ${version} läuft auf Port ${port}`)
  if (!db.get('SELECT 1 FROM users') && !env.SETUP_CODE) console.log(`Einrichtungscode: ${setupCode}`)
})
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  server.close()
  server.closeAllConnections()
  db.close()
  process.exit(0)
})
