# Häkchen

Selbst gehostete ToDo-App für Umbrel, als Webseite und Android-App. Bis zu 5 Benutzer, geteilte Listen, Unteraufgaben als Baum und Ketten, bei denen die Folgeaufgabe erst nach dem Abhaken des Vorgängers erscheint.

## Auf dem Umbrel installieren

Dieses Repository ist zugleich ein „Community App Store“ für Umbrel.

1. In Umbrel: App Store → Menü „…“ → Community App Stores → `https://github.com/maskiel/Haekchen` eintragen.
2. Dort Häkchen installieren.
3. Häkchen öffnen (`http://umbrel.local:4287`) und das erste Konto anlegen. Der Einrichtungscode ist das Standardpasswort, das Umbrel bei der App anzeigt.
4. In den Einstellungen weitere Personen einladen. Jede bekommt einen Code (7 Tage gültig, einmal verwendbar) und wählt ihr Passwort selbst.

Installation ohne GitHub und Zugriff über DynDNS: [INSTALLATION.md](INSTALLATION.md).

## Android-App

In der Weboberfläche unter Einstellungen → „Android-App herunterladen“. Android fragt einmalig, ob der Browser Apps installieren darf. Danach Serveradresse eingeben und anmelden, am einfachsten mit „Weiteres Gerät verbinden“ im Browser.

Aus anderen Apps lässt sich Text oder ein Link über „Teilen → Häkchen“ als Aufgabe speichern. Ohne Verbindung arbeitet die App weiter und gleicht später ab. Von Hand geht das mit „Jetzt synchronisieren“ in den Einstellungen, dort stehen auch der letzte Abgleich und der Grund, falls die App offline ist.

## Löschen und Notizen

Am Handy löscht Wischen nach links eine Aufgabe samt Unteraufgaben, „Rückgängig“ holt sie zurück. Am besten in der Mitte der Zeile ansetzen, denn vom Bildschirmrand aus bedeutet die Geste in Android „Zurück“.

In den Details steht unter dem Titel das Feld „Notizen“ für Links und Erklärungen. Links daraus erscheinen antippbar darunter, die erste Zeile auch in der Liste. Gespeichert wird beim Verlassen des Felds.

## Gruppen und Sortieren

Das Ordnersymbol neben „Neue Liste“ legt eine Gruppe an, etwa „Urlaub“, und ordnet ihr Listen zu. Gruppen lassen sich zuklappen und gelten nur für das eigene Konto, auch bei geteilten Listen. Beim Auflösen bleiben die Listen erhalten.

Das Sortiersymbol über einer Liste zeigt ihre Aufgaben alphabetisch oder nach Fälligkeit, auch die erledigten. Die eigene Reihenfolge bleibt dabei gespeichert, Unteraufgaben behalten ihre Reihenfolge. Die Auswahl gilt je Liste und Gerät.

## Tags

Beim Eintragen `#` und den Namen tippen, etwa `Milch #LIDL`, oder in den Details der Aufgabe auswählen. Sobald eine Liste Tags enthält, erscheint darüber eine Filterleiste:

- einmal antippen: nur Aufgaben mit diesem Tag (mehrere Tags sind kombinierbar)
- noch einmal: Aufgaben mit diesem Tag ausblenden
- ein drittes Mal: Filter wieder aus

„Ohne Tag“ filtert genauso die Aufgaben ohne Tag. Neue Aufgaben bekommen den Tag, nach dem gerade gefiltert wird. Unteraufgaben erben die Tags der Hauptaufgabe. Tags gelten für alle Mitglieder der Liste, der Filter nur für das eigene Gerät. Ein Tag verschwindet, wenn ihn keine Aufgabe mehr trägt, auch keine erledigte.

## Umzug von Microsoft To Do

Im Webinterface unter Einstellungen → „Aus Microsoft To Do importieren“, mit Anleitung im Dialog. Übernommen werden Listen, Aufgaben, Schritte (als Unteraufgaben), Notizen, Fälligkeit, Wichtig und Kategorien (als Tags). Nicht übernommen werden Erinnerungen, Wiederholungen, Dateianhänge, Freigaben und die von Hand sortierte Reihenfolge. In der Android-App gibt es diese Funktion nicht.

## Benachrichtigungen

Die Android-App meldet Änderungen anderer in geteilten Listen. Dafür ist einmalig ein kostenloses Firebase-Projekt nötig: [BENACHRICHTIGUNGEN.md](BENACHRICHTIGUNGEN.md).

## Zugriff von unterwegs

Hostname und Port sind frei wählbar. Über DynDNS und NAT gehört ein HTTPS-Proxy davor, etwa Nginx Proxy Manager aus dem Umbrel App Store; Schritte in [INSTALLATION.md](INSTALLATION.md). Port 4287 nicht direkt freigeben, sonst gehen Passwörter unverschlüsselt durchs Netz. Alternative ohne Portfreigabe: Tailscale.

## Sicherheit

- Ohne angemeldetes Gerät liefert der Server keine Daten; die Adresse zu kennen genügt nicht.
- Passwörter werden mit scrypt gespeichert, Gerätetoken und Codes nur als Hash.
- Nach 5 falschen Passwörtern greift eine wachsende Sperre für das Konto (bis 15 Minuten). Angemeldete Geräte sind davon nicht betroffen.
- Geräte lassen sich einzeln abmelden. Ein neues Passwort meldet alle anderen Geräte ab.
- Benachrichtigungen laufen als leeres Wecksignal über Google, ohne Namen und Aufgaben.
- Im Heimnetz läuft die Verbindung über HTTP, also unverschlüsselt.

## Entwicklung

```
npm install
npm run server     # Server auf Port 8080, Einrichtungscode steht in der Ausgabe
npm run dev        # Oberfläche mit automatischem Neuladen
npm test
```

Neue Version veröffentlichen: `version` in `package.json` erhöhen, dann

```
npm run android    # baut haekchen.apk
npm run build      # stellt haekchen-todo/hooks/app zusammen
git add -A && git commit -m "Version x.y.z" && git push
```

`android/haekchen.keystore` und `android/keystore.properties` sichern: Sie sind nicht im Repository. Ohne sie lassen sich installierte Apps nicht aktualisieren, nur neu installieren.

| Ordner | Inhalt |
|---|---|
| `server/` | Node-Server ohne Fremdpakete, Daten in SQLite |
| `web/` | Oberfläche (Preact), auch in der Android-App |
| `android/` | Android-Hülle (Capacitor) |
| `haekchen-todo/` | Umbrel-Paket; `hooks/app` wird erzeugt, nicht von Hand ändern |

Mehr als 5 Benutzer: `MAX_USERS` in `haekchen-todo/docker-compose.yml`. Die Datenbank liegt auf dem Umbrel im Datenordner der App unter `data/haekchen.db`.
