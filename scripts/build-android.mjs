// Baut die signierte APK als haekchen.apk. "npm run build" nimmt sie ins Umbrel-Paket auf.
import { execFileSync, execSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const [a, b, c] = version.split('.').map(Number)
const jdk = process.env.ANDROID_JDK ?? 'C:/Program Files/Android/Android Studio/jbr'
const sdk = process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk')

if (!existsSync('android/keystore.properties')) {
  const pw = randomBytes(18).toString('hex')
  execFileSync(join(jdk, 'bin/keytool'), ['-genkeypair', '-keystore', 'android/haekchen.keystore', '-alias', 'haekchen', '-keyalg', 'RSA',
    '-keysize', '3072', '-validity', '20000', '-storepass', pw, '-keypass', pw, '-dname', 'CN=Haekchen'], { stdio: 'inherit' })
  writeFileSync('android/keystore.properties', `storeFile=haekchen.keystore\nstorePassword=${pw}\nkeyAlias=haekchen\nkeyPassword=${pw}\n`)
  console.log('Neuer Signaturschlüssel angelegt: android/haekchen.keystore und android/keystore.properties bitte sichern.')
}
execSync('npx vite build web && npx cap copy android', { stdio: 'inherit', env: { ...process.env, HAEKCHEN_APP: '1' } })
const gradle = process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew'
execSync(`${gradle} assembleRelease --console=plain -q -PappVersionName=${version} -PappVersionCode=${a * 10000 + b * 100 + c}`,
  { cwd: 'android', stdio: 'inherit', env: { ...process.env, JAVA_HOME: jdk, ANDROID_HOME: sdk } })
copyFileSync('android/app/build/outputs/apk/release/app-release.apk', 'haekchen.apk')
console.log('Fertig: haekchen.apk')
