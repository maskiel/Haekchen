// Stellt Server und gebaute Oberfläche in haekchen-todo/hooks/app zusammen.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const out = 'haekchen-todo/hooks/app'
rmSync(out, { recursive: true, force: true })
for (const f of readdirSync('server').filter((f) => f.endsWith('.mjs'))) cpSync(`server/${f}`, `${out}/${f}`)
cpSync('web/dist', `${out}/web`, { recursive: true })
if (existsSync('haekchen.apk')) cpSync('haekchen.apk', `${out}/web/haekchen.apk`)
else console.warn('Hinweis: haekchen.apk fehlt, erst "npm run android" ausführen.')
writeFileSync(`${out}/version.txt`, version + '\n')
const manifest = 'haekchen-todo/umbrel-app.yml'
writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(/^version: .*$/m, `version: "${version}"`))
console.log(`Umbrel-Paket ${version} liegt in haekchen-todo/`)
