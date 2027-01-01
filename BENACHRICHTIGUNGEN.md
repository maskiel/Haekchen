# Benachrichtigungen einrichten

Einmalig, durch den Administrator. Du brauchst ein Google-Konto und einen PC. Der kostenlose Firebase-Tarif reicht.

Voraussetzung: Häkchen ab Version 1.1.0 auf dem Umbrel **und** auf den Handys. Die Handys brauchen Google-Play-Dienste.

## 1. Firebase-Projekt anlegen

1. <https://console.firebase.google.com> öffnen, anmelden und ein neues Projekt anlegen. Der Name ist frei. Google Analytics wird nicht gebraucht und kann aus bleiben.
2. Im Projekt eine **Android-App** hinzufügen. Als Paketname genau `de.haekchen.app` eintragen, der Rest ist freiwillig.
3. **`google-services.json`** herunterladen. Die weiteren Schritte des Assistenten (SDK einbauen) überspringen, das ist schon erledigt.

## 2. Dienstkontoschlüssel laden

1. In den Projekteinstellungen (Zahnrad) den Bereich **Dienstkonten** öffnen.
2. **Neuen privaten Schlüssel generieren** wählen und die JSON-Datei speichern.

Diese zweite Datei ist geheim: Wer sie hat, kann über dein Projekt Nachrichten verschicken. Nicht weitergeben und nicht in den Projektordner legen.

## 3. In Häkchen hochladen

1. Häkchen am PC als Administrator öffnen, **über die HTTPS-Adresse** oder im eigenen Heimnetz.
2. Einstellungen → „Firebase für Benachrichtigungen“ → „Dateien auswählen“ und **beide Dateien zusammen** markieren.
3. Häkchen prüft die Dateien und probiert den Schlüssel sofort bei Google aus. Danach kannst du die heruntergeladenen Dateien löschen; einen neuen Schlüssel kannst du jederzeit erzeugen.

## 4. Auf den Handys

1. App öffnen und die Android-Frage nach Benachrichtigungen erlauben.
2. In den Einstellungen muss „Aktiv auf diesem Gerät“ stehen.
3. „Testnachricht senden“ antippen und die App sofort verlassen.

## Was gemeldet wird

Änderungen **anderer** in **geteilten** Listen: Aufgabe eingetragen, erledigt oder wieder aktiviert. Wird durch das Abhaken eine Folgeaufgabe frei, steht sie dabei. Änderungen innerhalb weniger Sekunden werden zusammengefasst; wer etwas sofort rückgängig macht, löst keine Meldung aus. Ist die App gerade offen, erscheint keine Meldung, weil sich die Liste von selbst aktualisiert.

- Auslöser wählen: Einstellungen → Benachrichtigungen (gilt für alle eigenen Geräte)
- Eine Liste stummschalten: Liste öffnen → „…“ → Benachrichtigungen
- Ein Gerät ausnehmen: Einstellungen → „Auf diesem Gerät“

## Was Google erfährt

Nur, dass ein bestimmtes Gerät geweckt werden soll und wann. Namen, Listen und Aufgaben holt die App danach direkt vom eigenen Server. Dafür muss dieser für das Handy erreichbar sein, unterwegs also über die DynDNS-Adresse. Sonst erscheint nur „Es gibt Neuigkeiten in einer geteilten Liste“.

Der Dienstkontoschlüssel liegt in der Datenbank auf dem Umbrel und damit auch in Sicherungen davon.

## Wenn nichts ankommt

- Unter „Firebase für Benachrichtigungen“ steht der letzte Fehler, den Google gemeldet hat.
- „Google-Anmeldung fehlgeschlagen“ auf dem Handy: Internet und Play-Dienste prüfen, dann die App neu öffnen.
- Manche Hersteller bremsen Apps im Hintergrund stark. Dann Häkchen in den Android-Einstellungen von der Akku-Optimierung ausnehmen.
- Der Umbrel braucht Internetzugang zu `oauth2.googleapis.com` und `fcm.googleapis.com`.
