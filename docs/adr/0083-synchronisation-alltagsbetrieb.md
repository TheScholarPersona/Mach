# ADR-0083: Synchronisation im Alltag – Dauerbetrieb, Systemzustand, Konfliktübernahme, Backups

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Betrieb), [FEST] (Verhalten bei Backups und Serververlust)
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (Ergänzungen zu ADR-0082; kein neues Austauschformat, keine Plattformmigration)
- **Ergänzt:** ADR-0082 (Synchronisation über ein Operationsprotokoll). ADR-0082 bleibt unverändert.

## Kontext

Nach ADR-0082 lief der Abgleich technisch, aber nicht alltagstauglich (Paket „Sync alltagstauglich“ in `docs/roadmap-2027.md`):

- Der Server musste von Hand gestartet werden. Ohne `FORGE_SYNC_TOKEN` gab er bei jedem Start einen neuen Schlüssel aus.
- Ob der Abgleich funktioniert, sah man nur im Sync-Abschnitt, nicht im Systemzustand.
- Bei einem Konflikt ließ sich der überschriebene Wert nur von Hand zurückholen.
- Offen war, was beim Zurückspielen von Backups passiert – auf einem Gerät und auf dem Server.

Beim Prüfen dieser Fälle fielen drei Fehler auf:

1. „Aus Datei öffnen …“ übernahm die Geräte-ID und die Sync-Einstellungen der Datei. Zwei Datenbanken hätten dann unter
   derselben Kennung in denselben Raum geschrieben.
2. Wurde der Datenordner des Servers aus einer älteren Sicherung zurückgespielt, lag die gemerkte Position der Geräte hinter
   dem Ende des Servers. Neue Operationen bekamen dort schon „gesehene“ Nummern und wären übersprungen worden.
3. Nach dem Zurückspielen eines Backups öffnete der Dienst den Arbeitsbereich mit der Systemuhr statt mit der übergebenen
   Uhr. Im Browser ohne Auswirkung, in Tests aber falsch.

## Entscheidung

1. [EMPFEHLUNG] **Dauerbetrieb auf dem Mac mini:** `release/cuong-os-sync.plist` (launchd, `RunAtLoad`, `KeepAlive`) und die
   Anleitung `release/sync-server-mac-mini.md`.
   - Der Server hört nur auf `127.0.0.1`. Erreichbar ist er über `tailscale serve` mit https.
   - Zugangsschlüssel: zuerst `FORGE_SYNC_TOKEN`. Sonst liest der Server `<Datenordner>/zugangsschluessel.txt`. Fehlt die
     Datei, erzeugt er den Schlüssel einmal und legt ihn mit den Rechten 0600 dort ab (`loadOrCreateToken`).
   - So steht kein Geheimnis in der plist, und der Schlüssel bleibt über Neustarts gleich.
2. [FEST] **Systemzustand:** Ist Sync eingeschaltet, gibt es einen Punkt „Synchronisation“ (`assessSync`).
   - Warnung: kein erfolgreicher Abgleich seit mehr als 24 Stunden (`SYNC_STALE_MS`), der letzte Versuch ist fehlgeschlagen,
     es gibt noch nicht anwendbare Änderungen anderer Geräte oder offene Konflikte.
   - Ernst: kein Abgleich seit mehr als 7 Tagen.
   - Eigene Änderungen, die noch auf das Hochladen warten, werden im Text genannt.
   - Die Handlung führt zu „Daten & Sicherung“.
3. [FEST] **„Diesen Wert übernehmen“** (`adoptSyncConflict`): Bei einem Feldkonflikt wird der unterlegene Wert als gewöhnliches
   `record.update` mit der aktuellen Version geschrieben.
   - Er hat damit Journal, Rückgängig und eine neue HLC und gewinnt deshalb auf allen Geräten, ohne einen neuen Konflikt.
   - Danach ist der Konflikt erledigt.
   - Abgelehnt werden Definitionskonflikte (`sync.conflict_kind`), gelöschte Einträge, Felder oder Apps (`sync.conflict_gone`)
     und Werte, die nicht mehr zum Feld passen (`sync.conflict_value`).
4. [FEST] **Backup auf einem Gerät zurückspielen:** Die Geräte-ID bleibt, ebenso die Sync-Einstellungen mit der Position aus
   dem Backup.
   - Beim nächsten Abgleich kommt alles zurück, was seit dem Backup auf dem Server liegt, auch eigene spätere Änderungen.
   - Im Backup noch nicht hochgeladene Änderungen werden gesendet; der Server erkennt Doppeltes an der op_id.
   - Getestet: nichts doppelt, nichts verloren, danach nichts offen, und spätere Änderungen gewinnen weiter.
   - Die übergebene Uhr und Zufallsquelle bleiben beim Wiederöffnen erhalten.
5. [FEST] **„Aus Datei öffnen …“** (`prepareDatabaseCopy` → `detachCopy`): Die Kopie bekommt beim Öffnen eine eigene
   Geräte-ID. Die Synchronisation ist ausgeschaltet, bis sie dort bewusst eingeschaltet wird. Adresse, Raum und Schlüssel
   bleiben stehen.
6. [FEST] **Serververlust erkennen:** Das Gerät merkt sich neben der Position `cursor` die op_id der Operation an dieser
   Stelle (`cursorOp`). Die erste Abrufseite beginnt eine Stelle früher.
   - Ein Verlust liegt vor, wenn der Server weniger Operationen kennt, an der Stelle keine oder eine andere Operation steht.
   - Dann setzt das Gerät alle synchronisierbaren Journal-Einträge zurück, auch übernommene fremde Einträge mit ihrer
     ursprünglichen Kennung (`resetOutgoing(ws, { all: true })`).
   - Danach lädt es alles hoch und holt von vorn ab. Der Bericht meldet `serverRecovered`; dies geschieht einmal je Durchgang.
   - Das deckt auch den Fall ab, dass ein anderes Gerät den Server schon wieder aufgefüllt hat.
   - Ältere Stände ohne gemerkte op_id lernen sie beim nächsten Abgleich.
   - Das Austauschformat und der Server bleiben unverändert.

## Folgen

- Positiv: Der Server läuft ohne Pflege. Störungen erscheinen im Systemzustand. Konflikte lassen sich mit einem Klick
  auflösen. Backups von Geräten und Server lassen sich gefahrlos zurückspielen.
- Negativ: Jede Abfrage überträgt eine Operation mehr (die Prüfstelle). Nach einem Serververlust laden alle Geräte ihr
  ganzes Journal erneut hoch; bei großen Datenbanken dauert das mehrere Durchgänge.
- [OFFEN] Änderungen, die beim Zurückspielen eines Geräte-Backups noch nicht hochgeladen waren, stehen nur im
  automatischen Backup „vor dem Zurückspielen“. Eine Warnung vor dem Zurückspielen wäre eine Ergänzung.
- [OFFEN] Zurückgestellte Änderungen (`_forge_sync_pending`) eines Geräts erreichen einen verlorenen Server nicht erneut;
  sie liegen weiter beim ursprünglichen Gerät im Journal und kommen von dort.

## Prüfung

- `packages/app-service/test/health.test.ts` („Systemzustand: Synchronisation“).
- `packages/app-service/test/sync.test.ts`: Konfliktübernahme, Backup zurückspielen, Server-Datenordner zurückspielen,
  „Aus Datei öffnen“.
- `tools/forge-sync/test/sync-server.test.mjs` (Zugangsschlüssel aus Umgebung oder Datei).
