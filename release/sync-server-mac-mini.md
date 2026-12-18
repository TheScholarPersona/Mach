# Sync-Server auf dem Mac mini (Dauerbetrieb über Tailscale)

Diese Anleitung richtet `cuong-os-sync.mjs` so ein, dass er auf einem Mac mini immer läuft: Er startet beim Anmelden,
startet nach einem Absturz neu und ist für iPhone, iPad und MacBook im eigenen Tailscale-Netz über **https** erreichbar
(ADR-0082, ADR-0083). Ein Server dient beliebig vielen Geräten und Räumen.

## 1. Dateien ablegen

1. Node 18 oder neuer installieren (z. B. `brew install node`). Pfad merken: `which node`.
2. Ordner anlegen und die Dateien aus `release/` hineinkopieren:

   ```sh
   mkdir -p ~/cuong-os
   cp cuong-os-sync.mjs cuong-os-sync.plist ~/cuong-os/
   ```

3. Einmal von Hand starten, um zu prüfen, dass alles geht:

   ```sh
   cd ~/cuong-os && node cuong-os-sync.mjs --host 127.0.0.1 --data ~/cuong-os/sync-daten
   ```

   Beim ersten Start erzeugt der Server einen **Zugangsschlüssel**, gibt ihn aus und speichert ihn in
   `~/cuong-os/sync-daten/zugangsschluessel.txt` (nur für Sie lesbar). Er bleibt bei jedem Neustart gleich.
   Mit `Ctrl+C` beenden.

## 2. Als Hintergrunddienst einrichten (launchd)

1. In `~/cuong-os/cuong-os-sync.plist` überall `BENUTZER` durch Ihren Kurznamen ersetzen (`whoami`) und den
   Pfad zu node anpassen, falls `which node` etwas anderes zeigt als `/opt/homebrew/bin/node`.
2. Installieren und starten:

   ```sh
   cp ~/cuong-os/cuong-os-sync.plist ~/Library/LaunchAgents/de.cuong-os.sync.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/de.cuong-os.sync.plist
   ```

3. Prüfen: `curl http://127.0.0.1:8788/_status` antwortet mit `{"server":"cuong-os-sync",…}`. Meldungen stehen in
   `~/cuong-os/sync-server.log`.

Nützlich:

| Aufgabe | Befehl |
| --- | --- |
| Neu starten (z. B. nach einem Update von `cuong-os-sync.mjs`) | `launchctl kickstart -k gui/$(id -u)/de.cuong-os.sync` |
| Anhalten und abmelden | `launchctl bootout gui/$(id -u)/de.cuong-os.sync` |
| Zustand ansehen | `launchctl print gui/$(id -u)/de.cuong-os.sync` |

Der Dienst läuft, solange Sie am Mac mini angemeldet sind. Damit er nach einem Stromausfall von selbst wiederkommt:
„Systemeinstellungen → Energie“: „Nach Stromausfall automatisch starten“ und „Automatischen Ruhezustand verhindern“
einschalten; unter „Benutzer:innen & Gruppen“ die automatische Anmeldung einschalten (geht nicht bei eingeschaltetem
FileVault – dann nach einem Neustart einmal anmelden).

## 3. Über Tailscale mit https erreichbar machen

Der Server hört nur auf `127.0.0.1`; nach außen geht es ausschließlich über Tailscale:

```sh
tailscale serve --bg --https=8789 8788
tailscale serve status
```

`tailscale serve status` zeigt die Adresse, z. B. `https://mac-mini.tailnet-name.ts.net:8789`. Die Einstellung bleibt
über Neustarts erhalten. Voraussetzung in der Tailscale-Verwaltung: MagicDNS und HTTPS-Zertifikate eingeschaltet.
https ist nötig, weil CUONG OS auf dem iPhone von einer https-Adresse läuft und Safari von dort kein http erlaubt.

### CUONG OS selbst über den Mac mini ausliefern (für iPhone und iPad)

Derselbe Mac mini kann auch die Seite liefern. `cuong-os.html` und `cuong-os-sw.js` (Offline-Start, ADR-0098) in
einen eigenen Ordner legen und auf Port 443 freigeben:

```sh
mkdir -p ~/cuong-os/web
cp cuong-os.html cuong-os-sw.js ~/cuong-os/web/
tailscale serve --bg --https=443 ~/cuong-os/web
```

Auf dem iPhone (Tailscale-App verbunden) `https://mac-mini.tailnet-name.ts.net/cuong-os.html` in Safari öffnen und
„Teilen → Zum Home-Bildschirm“ wählen. Ab jetzt nur noch über dieses Symbol starten: Die Daten hängen an genau dieser
Adresse. Nach dem ersten Start mit Netz startet CUONG OS auch ohne Verbindung zum Mac mini; „Systemzustand →
Offline-Start“ zeigt „In Ordnung“. Für ein Update nur die beiden Dateien im Ordner ersetzen.

Liefert Tailscale den Ordner nicht aus (je nach Version darf die App aus dem App Store nicht jeden Ordner lesen), im
Ordner `npx serve -l 3000` als Dienst starten und stattdessen `tailscale serve --bg --https=443 3000` verwenden.

## 4. In CUONG OS eintragen (auf jedem Gerät)

1. „Integrationen → Netz-Freigaben“: die Adresse aus Schritt 3 hinzufügen.
2. „Daten & Sicherung → Synchronisation zwischen Geräten“: Adresse, Raum (z. B. `familie`) und den Schlüssel aus
   `zugangsschluessel.txt` eintragen, „Eingeschaltet“ anhaken, speichern.
3. Weitere Geräte am besten mit einer neuen, leeren Datenbank beitreten lassen.

Ob alles läuft, zeigt „Systemzustand“: Er warnt, wenn ein Gerät länger als einen Tag nicht abgleichen konnte, wenn
Änderungen anderer Geräte noch nicht angewendet werden können oder Konflikte offen sind.

## 5. Datenordner sichern

Alles, was der Server weiß, liegt in `~/cuong-os/sync-daten` (je Raum `spaces/<raum>/ops.jsonl` und `blobs/`,
dazu `zugangsschluessel.txt`). Die Daten liegen **unverschlüsselt** darin – Sicherungen genauso schützen wie die
Geräte selbst.

- **Time Machine** sichert den Ordner automatisch mit, wenn der Benutzerordner gesichert wird.
- **Von Hand oder per Kalender-Aufgabe:**

  ```sh
  mkdir -p ~/Sicherungen && tar -czf ~/Sicherungen/cuong-os-sync-$(date +%F).tar.gz -C ~/cuong-os sync-daten
  ```

  Das geht im laufenden Betrieb: Der Server hängt nur an; eine halb geschriebene letzte Zeile ergänzt er beim
  nächsten Start.

**Zurückspielen:** Dienst anhalten (`launchctl bootout …`), `sync-daten` durch die Sicherung ersetzen, Dienst wieder
starten (`launchctl bootstrap …`). Die Geräte erkennen beim nächsten Abgleich, dass der Server einen älteren Stand hat,
laden alles, was sie besitzen, erneut hoch (der Server erkennt Doppeltes) und holen von vorn ab. Nichts, was noch auf
einem Gerät liegt, geht verloren. Ging die Sicherung samt Schlüsseldatei verloren, erzeugt der Server einen neuen
Schlüssel, der dann auf allen Geräten neu einzutragen ist.

## 6. Backups der Geräte und Synchronisation

- Ein **Backup zurückspielen** auf einem Gerät mit eingeschaltetem Sync: Das Gerät holt danach alles nach, was seit dem
  Backup auf dem Server liegt – auch die eigenen späteren Änderungen. Änderungen, die zum Zeitpunkt des Zurückspielens
  noch nicht hochgeladen waren, stehen nur im automatisch angelegten Backup „vor dem Zurückspielen“. Darum vorher
  „Jetzt abgleichen“.
- **„Aus Datei öffnen …“** legt eine neue Datenbank an. Sie bekommt eine eigene Geräte-Kennung, und die
  Synchronisation ist dort zunächst ausgeschaltet – so schreiben nie zwei Datenbanken unter derselben Kennung in
  denselben Raum.
