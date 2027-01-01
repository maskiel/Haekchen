# Häkchen auf dem Umbrel installieren

Dieser Weg kommt ohne GitHub aus: Du kopierst die App direkt auf den Umbrel und probierst sie in Ruhe aus. Erst wenn alles passt, veröffentlichst du sie (Teil 4).

`umbrel.local` kannst du überall durch die IP-Adresse des Umbrel ersetzen.

## Teil 1: Testinstallation im Heimnetz

**1. App auf den Umbrel kopieren.** In PowerShell auf deinem Windows-PC (Passwort ist dein Umbrel-Passwort):

```powershell
scp -r "D:\Home\MAS\Development\Haekchen\haekchen-todo" umbrel@umbrel.local:
```

**2. Per SSH anmelden:**

```powershell
ssh umbrel@umbrel.local
```

**3. App in den Store-Ordner legen und installieren.** Diese Befehle laufen auf dem Umbrel:

```bash
STORE=$(ls -d ~/umbrel/app-stores/getumbrel-umbrel-apps-github-* | head -n 1)
echo "$STORE"
cp -r ~/haekchen-todo "$STORE/"
sudo umbreld client apps.install.mutate --appId haekchen-todo
```

`echo` muss einen Ordner anzeigen. Bleibt die Zeile leer, hier abbrechen. Kopieren und Installieren direkt nacheinander ausführen: Umbrel aktualisiert seinen Store regelmäßig und entfernt den Ordner dabei wieder. Der installierten App schadet das nicht.

**4. Prüfen, ob sie läuft:**

```bash
sudo umbreld client apps.state.query --appId haekchen-todo
sudo umbreld client apps.logs.query --appId haekchen-todo
```

Im Protokoll sollte „Häkchen 1.5.2 läuft auf Port 8080“ stehen. Das ist der interne Port, von außen gilt 4287.

**5. Erstes Konto anlegen.** `http://umbrel.local:4287` öffnen. Der Einrichtungscode ist das Standardpasswort, das Umbrel bei der App anzeigt. Falls du es dort nicht findest, steht es auch in der Ausgabe von `sudo umbreld client apps.list.query` beim Eintrag `haekchen-todo`.

Mach diesen Schritt, bevor du den Zugriff von außen freigibst. Das App-Symbol fehlt in Umbrel, bis das Projekt auf GitHub liegt.

## Teil 2: Zugriff von außen über DynDNS und NAT

Die App ist an keine feste Adresse gebunden: Hostname und Port dürfen beliebig sein. Eines ist aber wichtig:

> **Den Port 4287 nicht direkt ins Internet weiterleiten.** Häkchen spricht selbst nur HTTP. Passwörter und Aufgaben gingen dann unverschlüsselt durchs Netz. Davor gehört ein HTTPS-Proxy.

Im Folgenden steht `name.dyndns.example` für deine DynDNS-Adresse.

**1. „Nginx Proxy Manager“** aus dem Umbrel App Store installieren.

**2. Portfreigaben im Router** auf die IP-Adresse des Umbrel:

| Port außen | Port am Umbrel | Zweck |
|---|---|---|
| 443 | 40443 | Häkchen über HTTPS |
| 80 | 40080 | Ausstellen und Erneuern des Zertifikats |

Gib dem Umbrel im Router eine feste IP-Adresse. Ist Port 443 schon belegt, geht außen auch ein anderer, zum Beispiel 8443 → 40443. Die Adresse lautet dann `https://name.dyndns.example:8443`. Port 80 muss für das Zertifikat trotzdem von außen erreichbar sein, sonst brauchst du die DNS-Prüfung deines Anbieters.

**3. Im Nginx Proxy Manager „Add Proxy Host“:**

| Feld | Wert |
|---|---|
| Domain Names | `name.dyndns.example` |
| Scheme | `http` |
| Forward Hostname / IP | `umbrel.local` oder die IP-Adresse des Umbrel |
| Forward Port | `4287` |
| Block Common Exploits | an |
| Websockets Support | nicht nötig |
| Access List | „Publicly Accessible“ (eine zusätzliche Passwortabfrage würde die App aussperren) |

Im Reiter **SSL**: „Request a new SSL Certificate“ und „Force SSL“ einschalten.

**4. Testen:** Handy ins Mobilfunknetz (WLAN aus) und `https://name.dyndns.example` öffnen. Es muss die Anmeldung ohne Zertifikatswarnung erscheinen.

### Eine Adresse für drinnen und draußen

Die Android-App merkt sich genau eine Serveradresse. Trag dort die DynDNS-Adresse ein. Damit sie auch im eigenen WLAN geht, muss der Router „NAT-Loopback“ (auch „Hairpin-NAT“) beherrschen. Test: Im WLAN die DynDNS-Adresse im Handy-Browser öffnen. Klappt das nicht, im Router oder einem lokalen DNS-Server die DynDNS-Adresse auf den Umbrel zeigen lassen; dann müssen dort auch die Ports 80 und 443 passen.

### Einladungen

Öffne Häkchen über die DynDNS-Adresse, bevor du jemanden einlädst. Der Einladungslink übernimmt die Adresse, unter der du gerade arbeitest.

### Wenn es von außen nicht geht

- **Kein Zugriff trotz Freigabe:** Manche Anschlüsse haben keine eigene öffentliche IPv4-Adresse (DS-Lite, CGNAT). Dann greift eine IPv4-Freigabe nicht. Vergleiche die IPv4-Adresse im Router mit der auf einer „Wie ist meine IP“-Seite.
- **Zertifikat wird nicht ausgestellt:** Port 80 → 40080 prüfen und ob der DynDNS-Name auf deine aktuelle Adresse zeigt.
- **„502 Bad Gateway“:** Der Proxy erreicht Häkchen nicht. IP-Adresse statt `umbrel.local` eintragen und Scheme `http` prüfen.

### Wie sicher ist das?

Ohne Anmeldung sieht man von außen nur die Anmeldeseite. Fünf falsche Passwörter sperren die Anmeldung für dieses Konto zeitweise, bis zu 15 Minuten. Angemeldete Geräte laufen dabei weiter. Verwende trotzdem lange Passwörter, denn die Seite ist öffentlich erreichbar. Sicherer, aber mit Zusatzprogramm auf jedem Gerät, ist Tailscale: Damit entfällt die Portfreigabe ganz.

## Teil 3: Android-App

1. Auf dem Handy Häkchen im Browser öffnen, anmelden, Einstellungen → „Android-App herunterladen“, installieren und die Installation aus dem Browser erlauben.
2. In der App die Serveradresse eintragen, zum Beispiel `https://name.dyndns.example`.
3. Anmelden, oder in einem angemeldeten Browser „Weiteres Gerät verbinden“ wählen und den Code eingeben.

Benachrichtigungen bei Änderungen in geteilten Listen richtest du mit [BENACHRICHTIGUNGEN.md](BENACHRICHTIGUNGEN.md) ein.

## Während der Testphase

**Geänderte Version einspielen:** `version` in `package.json` erhöhen, `npm run android` und `npm run build` ausführen. Danach auf dem Umbrel den alten Stand entfernen, neu kopieren und aktualisieren:

```bash
rm -r ~/haekchen-todo            # auf dem Umbrel, vor dem erneuten scp
```
```bash
# nach dem scp, STORE wie in Teil 1 gesetzt
cp -r ~/haekchen-todo "$STORE/"
sudo umbreld client apps.update.mutate --appId haekchen-todo
```

**Daten sichern** (auf dem Umbrel):

```bash
sudo umbreld client apps.stop.mutate --appId haekchen-todo
sudo cp -r ~/umbrel/app-data/haekchen-todo/data ~/haekchen-sicherung
sudo umbreld client apps.start.mutate --appId haekchen-todo
```

**Wieder entfernen:** in Umbrel deinstallieren. Dabei werden auch alle Aufgaben gelöscht.

## Teil 4: Wenn alles passt

Projekt committen und nach GitHub hochladen (siehe `README.md`), dann die Repository-Adresse in Umbrel als Community App Store eintragen. Die App-Kennung bleibt gleich, deshalb musst du nichts neu installieren: Deine Daten bleiben, und künftige Versionen erscheinen als normales Update.
