# Anwendungsserver mit zentraler Datenbank

`cuong-os-server.mjs` hält eine SQLite-Datenbank für alle Ihre Geräte (ADR-0113). Die Geräte brauchen nur einen Browser; gespeichert wird
ausschließlich auf dem Server. Diese Anleitung beschreibt den Betrieb auf einem Mac mini. Geprüft ist der Server bisher unter Linux mit
Chromium, noch nicht auf einem echten Mac oder iPhone.

## 1. Ausprobieren

1. Node **22.13 oder neuer** installieren (z. B. `brew install node`) und prüfen: `node --version`.
2. Beide Dateien aus demselben Release in einen Ordner legen und starten:

   ```sh
   mkdir -p ~/cuong-os
   cp cuong-os-server.mjs cuong-os-server.plist cuong-os.html ~/cuong-os/
   cd ~/cuong-os && node cuong-os-server.mjs --data ~/cuong-os/server-daten
   ```

3. `http://localhost:8000` öffnen, den **Einrichtungscode** aus dem Terminal eingeben und ein Passwort mit mindestens 10 Zeichen festlegen.
   Oben rechts steht danach „Server · zentral“.

Mit `Ctrl+C` beenden. Passwort und Daten bleiben erhalten.

## 2. Vorhandene Daten übernehmen

1. Im bisherigen CUONG OS „Backup“ erstellen.
2. Auf dem Server „Daten & Sicherung → Aus Datei öffnen …“ wählen und die Backup-Datei laden. Sie wird eine eigene Datenbank und
   lässt sich sofort öffnen.
3. Ab jetzt nur noch auf dem Server arbeiten. Die Daten im alten Browser bleiben liegen, werden aber nicht mehr aktualisiert.
   War die Synchronisation eingeschaltet, schalten Sie sie auf dem alten Gerät aus.

Zurück geht es genauso: Backup auf dem Server erstellen und in der HTML-Datei öffnen.

## 3. Dauerbetrieb (launchd)

1. In `~/cuong-os/cuong-os-server.plist` überall `BENUTZER` durch Ihren Kurznamen ersetzen (`whoami`) und den Pfad zu node prüfen (`which node`).
2. Den von Hand gestarteten Server beenden, dann:

   ```sh
   cp ~/cuong-os/cuong-os-server.plist ~/Library/LaunchAgents/de.cuong-os.server.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/de.cuong-os.server.plist
   ```

Meldungen und der Einrichtungscode stehen in `~/cuong-os/server.log`.

| Aufgabe | Befehl |
| --- | --- |
| Neu starten | `launchctl kickstart -k gui/$(id -u)/de.cuong-os.server` |
| Anhalten | `launchctl bootout gui/$(id -u)/de.cuong-os.server` |
| Zustand ansehen | `launchctl print gui/$(id -u)/de.cuong-os.server` |

Der Dienst läuft, solange Sie am Mac mini angemeldet sind. Hinweise zu Stromausfall und Ruhezustand: `sync-server-mac-mini.md`, Abschnitt 2.

## 4. Von iPhone, iPad und MacBook zugreifen

Der Server hört nur auf dem eigenen Rechner. Andere Geräte erreichen ihn verschlüsselt über Tailscale:

```sh
tailscale serve --bg --https=8443 8000
tailscale serve status
```

Die angezeigte Adresse (z. B. `https://mac-mini.tailnet-name.ts.net:8443`) auf dem Gerät öffnen, anmelden und auf dem iPhone über
„Teilen → Zum Home-Bildschirm“ ablegen. Die Adresse nicht öffentlich freigeben (`tailscale funnel` nicht verwenden).

`--host 0.0.0.0` macht den Server direkt im Heimnetz erreichbar, aber **unverschlüsselt**: Passwort und Daten können dort mitgelesen werden.

## 5. Mitteilungen einschalten

Der Server meldet Termine, Aufgaben mit Uhrzeit und Hinweise aus Automationen und schickt morgens um 7 Uhr eine Tagesübersicht, auch wenn
CUONG OS überall geschlossen ist (ADR-0115). Auf jedem Gerät einmal:

1. CUONG OS über die https-Adresse aus Abschnitt 4 öffnen. Auf iPhone und iPad vom Symbol auf dem Home-Bildschirm, mit iOS oder iPadOS 16.4
   oder neuer.
2. „Daten & Sicherung → Mitteilungen → Auf diesem Gerät einschalten“ wählen und die Frage des Geräts erlauben.
3. „Testmitteilung senden“ antippen und das Gerät sperren. Nach zehn Sekunden erscheint die Mitteilung.

Was gemeldet wird, die Ruhezeit und die Uhrzeit der Übersicht stellen Sie an derselben Stelle ein; das gilt für alle Geräte.

- Einzeln gemeldet wird nur, was eine Uhrzeit hat. Einträge mit bloßem Datum stehen in der Tagesübersicht.
- Der Mac mini muss wach und mit dem Internet verbunden sein. Der Text ist bis zum Gerät verschlüsselt; zugestellt wird er über den
  Hersteller des Browsers, auf iPhone und Mac also über Apple.
- Kommt nichts an, steht der Grund in der Liste der Geräte, zum Beispiel eine Ablehnung durch Apple.
- Geräte und Einstellungen liegen in `server-daten/mitteilungen.json`, nicht in den Backups. Nach einem Umzug ohne diese Datei schalten Sie
  Mitteilungen auf jedem Gerät neu ein.

**Apple Kalender, Erinnerungen und Kontakte:** Läuft `cuong-os-apple.mjs` auf demselben Mac mini und ist der Abgleich unter „Integrationen“
eingeschaltet, gleicht der Server alle fünf Minuten selbst ab.

## 6. Sichern

- Der Server legt täglich ein Backup in `server-daten/backups` ab, wenn sich etwas geändert hat, und behält die letzten sieben je Datenbank.
  Es liegt auf **demselben Datenträger** und ist **unverschlüsselt**, wie die Datenbank selbst.
- Zusätzlich regelmäßig selbst ein Backup erstellen und woanders ablegen, z. B. in iCloud Drive.
- Löschen Sie eine Datenbank, bleiben ihre letzten Backups im Ordner `backups` liegen, bis Sie sie selbst entfernen.
- Den Ordner `server-daten` nur bei **angehaltenem** Server von Hand kopieren. Die Dateien in `backups` lassen sich jederzeit kopieren.

Zurückspielen: „Daten & Sicherung → Backup wiederherstellen …“ und eine Datei aus `backups` wählen.

## 7. Aktualisieren

Backup erstellen, `cuong-os-server.mjs` **und** `cuong-os.html` aus demselben Release ersetzen, Dienst neu starten, Seiten neu laden.

## 8. Passwort vergessen

Dienst anhalten und einmal von Hand starten:

```sh
cd ~/cuong-os && node cuong-os-server.mjs --data ~/cuong-os/server-daten --passwort-zuruecksetzen
```

Im Browser mit dem neuen Einrichtungscode ein Passwort festlegen, beenden und den Dienst wieder starten. Die Daten bleiben unverändert.

## Grenzen

- Ein gemeinsames Passwort; der Verlauf unterscheidet keine Personen.
- Änderungen anderer Geräte erscheinen nach dem Neuladen oder Seitenwechsel. Ändern zwei Geräte denselben Eintrag, wird die zweite Änderung
  abgelehnt und die Eingabe bleibt stehen.
- Ein Wechsel der Datenbank gilt für alle Geräte.
- Synchronisation und Relay laufen nur, solange eine Seite geöffnet ist. Zeitgesteuerte Automationen, Mitteilungen und der Apple-Abgleich
  laufen immer.
- Gemeldet wird nur aus der geöffneten Datenbank. Auf einem Gerät gelesene Mitteilungen bleiben auf den anderen stehen.
- Ohne Verbindung zum Server ist keine Arbeit möglich.
- Browser unterscheiden Anmeldungen nach Rechnername, nicht nach Port. Betreiben Sie unter demselben Namen nur Dienste, denen Sie vertrauen.
