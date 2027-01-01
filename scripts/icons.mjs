// Erzeugt PNG-Icons aus icon.svg mit einem installierten Chrome. Nur nach Änderungen am Icon nötig.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const svg = readFileSync('web/public/icon.svg', 'utf8')
const tmp = mkdtempSync(join(tmpdir(), 'icons-'))
const make = (size, out) => {
  const html = join(tmp, `${size}.html`)
  writeFileSync(html, `<body style="margin:0;overflow:hidden">${svg.replace('<svg', `<svg style="display:block" width="${size}" height="${size}"`)}`)
  execFileSync(chrome, ['--headless', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', `--user-data-dir=${tmp}/p`, `--window-size=${size},${size}`, `--screenshot=${resolve(out)}`, html], { stdio: 'ignore' })
}
make(192, 'web/public/icon-192.png')
make(512, 'web/public/icon-512.png')
