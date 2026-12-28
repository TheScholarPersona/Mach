# 06 – Persistenz- und Synchronisationsstrategie

Grundlage: [ADR-0010](../adr/0010-aenderungsjournal-und-sync-vorbereitung.md), [ADR-0011](../adr/0011-sqlite-wasm-und-opfs.md), [ADR-0013](../adr/0013-synchronisationsstrategie.md), [ADR-0016](../adr/0016-blob-store.md).

## 1. Persistenz je Plattform

| Gerät | Primärspeicher | Status | Risiko |
|---|---|---|---|
| MacBook (Safari, Chrome, Firefox) | OPFS über SQLite-WASM `opfs-sahpool` | [ANNAHME] Spike S1 | gering |
| iPad (Safari, Home-Bildschirm-App) | OPFS | [ANNAHME] Spike S1, S2 | **mittel**: Speicher-Räumung durch das System, Quoten |
| iPhone (Safari, Home-Bildschirm-App) | OPFS | [ANNAHME] Spike S1, S2 | **mittel** wie iPad |
| optional native Hülle | SQLite nativ im App-Container | [OFFEN] | gering, aber Apple-Entwicklerkonto |
| optionaler Server | SQLite-Datei auf dem Server | ab 0.8 | gering |

**Annahmen zu iOS, die Spike S2 prüfen muss:**

1. Als Home-Bildschirm-App installierte Web-Apps haben einen eigenen, dauerhaften Speicher und unterliegen nicht der 7-Tage-Löschregel von Safari für Websites.
2. `navigator.storage.persist()` wird in installierten Web-Apps gewährt.
3. OPFS mit synchronen Zugriffshandles im Worker funktioniert auf aktuellen iOS-Versionen stabil, auch nach Neustart des Geräts und nach iOS-Updates.
4. Der verfügbare Speicher reicht für einige hundert MB Datenbank plus Blobs.

**Unabhängig vom Ergebnis gilt [EMPFEHLUNG]:** Der lokale Browserspeicher wird **nie als einzige Kopie** behandelt. Die App erinnert an Backups und zeigt den Zeitpunkt des letzten Backups dauerhaft sichtbar an, solange keine Synchronisation aktiv ist (siehe [09](09-backup-und-wiederherstellung.md)).

**Verboten [FEST]:** Eine aktive SQLite-Datei über iCloud Drive, Dropbox oder ähnliche Dateisynchronisation abgleichen (Handover §8). Erlaubt ist, *abgeschlossene Backup-Pakete* dort abzulegen.

## 2. Vorbereitung auf Synchronisation ab 0.1

Synchronisation wird erst in 0.8 gebaut (Versionszählung ADR-0056; vorher „0.7“). Die folgenden Eigenschaften müssen aber **von Anfang an** im Datenmodell stehen, weil Nachrüsten eine Migration aller Bestandsdaten erfordern würde [EMPFEHLUNG, schwer nachrüstbar]:

| Eigenschaft | Umsetzung | Zweck |
|---|---|---|
| Global eindeutige IDs ohne Koordination | UUIDv7 für Datensätze, Zufalls-IDs für Definitionen | Offline-Anlage auf mehreren Geräten ohne Kollision |
| Löschmarkierungen | `_deleted_at`, Tombstones bleiben erhalten | Löschungen synchronisierbar, wiederherstellbar |
| Hybride logische Uhr (HLC) | `_hlc` pro Zeile, `_field_hlc` pro Feld, `hlc` im Journal | Reihenfolge von Änderungen ohne verlässliche Gerätezeit |
| Geräte-ID | `_forge_device`, im Journal | Herkunft, Konfliktauflösung, Diagnose |
| Änderungsjournal | `_forge_journal`, jede Änderung in derselben Transaktion | Grundlage für Sync, Undo, Audit, Automationen |
| Idempotente Operationen | `op_id` eindeutig, `clientOpId` bei Commands | doppelte Zustellung ist harmlos |
| Definitionsrevisionen mit Hash | `_forge_app_revision` | Definitionen vergleichbar und übertragbar |

HLC-Format: `<Millisekunden seit Epoche, 13 Stellen>-<Zähler, 4 Stellen hex>-<Geräte-ID>`, lexikografisch sortierbar. Die Gerätezeit fließt nur als Untergrenze ein; Uhrsprünge rückwärts werden durch den Zähler abgefangen.

## 3. Zielbild Synchronisation (0.8, früher 0.7) [EMPFEHLUNG, Technologie OFFEN]

### 3.1 Prinzip: Operationen statt Dateien

```mermaid
sequenceDiagram
  participant A as Gerät A (lokal SQLite)
  participant R as Relay-Server (selbst betrieben)
  participant B as Gerät B (lokal SQLite)
  A->>A: Command → Transaktion: Fachtabelle + Journal
  A->>R: push(ops seit letztem Ack)
  R->>R: speichern (append-only, idempotent über op_id)
  R-->>A: ack(bis HLC x)
  B->>R: pull(seit HLC y)
  R-->>B: ops
  B->>B: ops anwenden (feldweise LWW), eigene Konflikte protokollieren
```

- Der Server ist **dumm**: Er speichert und verteilt Operationen, versteht aber die Fachdaten nicht. Das ermöglicht Ende-zu-Ende-Verschlüsselung (Payload verschlüsselt, nur Metadaten wie HLC und Geräte-ID im Klartext) **[OFFEN]**.
- Derselbe Server stellt die **Integrations-API** für externe Dienste wie Node-RED bereit ([ADR-0020](../adr/0020-node-red-integration.md)). Dafür braucht er ein lesbares Replikat des Workspace. Das steht im Zielkonflikt mit Ende-zu-Ende-Verschlüsselung und wird bei der Sync-Entscheidung mitentschieden.
- Jedes Gerät kann den Gesamtzustand aus Snapshot plus Operationen rekonstruieren. Neue Geräte erhalten zuerst ein Backup-Paket, dann die Operationen danach.
- Der Server kann eine einzige Docker-Anwendung mit eigener SQLite-Datei sein. Er ist auf einem Heimserver, einem gemieteten Kleinstserver oder lokal betreibbar (Frage 18 bleibt **[OFFEN]**).

### 3.2 Konfliktregeln

| Fall | Regel | Status |
|---|---|---|
| Zwei Geräte ändern **verschiedene Felder** desselben Datensatzes | beide Änderungen bleiben erhalten | [EMPFEHLUNG] |
| Zwei Geräte ändern **dasselbe Feld** | höchster HLC gewinnt (LWW); der unterlegene Wert wird im Konfliktprotokoll aufbewahrt und in der UI angeboten | [EMPFEHLUNG] |
| Änderung gegen Löschung | Löschung gewinnt, Datensatz bleibt im Papierkorb wiederherstellbar; Änderung wird protokolliert | [EMPFEHLUNG] |
| Mehrfachauswahl, n:m-Verknüpfungen | als Mengen pro Element (hinzufügen/entfernen mit HLC), nicht als ganzer Wert | [EMPFEHLUNG] |
| Langtext gleichzeitig bearbeitet | LWW in 0.8; zeichenweises Zusammenführen (CRDT, z. B. Yjs) nur bei Bedarf | [OFFEN] |
| Eindeutigkeit verletzt (zwei Geräte legen „M-AB 1234" an) | beide Datensätze bleiben, Integritätswarnung zur manuellen Klärung | [EMPFEHLUNG] |
| Fremdschlüssel zeigt auf noch nicht empfangenen Datensatz | Anwendung zurückstellen, bis Ziel eintrifft (Ops in Transaktionsgruppen) | [EMPFEHLUNG] |

### 3.3 Synchronisation von Definitionen (Frage 11)

Definitionen sind gefährlicher als Daten, weil sie das Schema verändern. Deshalb ein **eigener, strengerer Pfad** [EMPFEHLUNG]:

1. Eine Definitionsänderung ist eine Operation `definition.publish { appId, revision, parentRevision, hash, definition, plan }`.
2. Ein Gerät wendet sie nur an, wenn `parentRevision` seiner aktiven Revision entspricht (**lineare Historie**).
3. Haben zwei Geräte offline unabhängig voneinander veröffentlicht, entsteht eine **Verzweigung**. Sie wird **nicht automatisch zusammengeführt**. Das zweite Gerät erhält einen Konfliktdialog: eigene Änderungen auf die neue Basis anwenden (3-Wege-Diff auf Definitionsebene, möglich durch stabile IDs) oder verwerfen.
4. Datenoperationen, die sich auf eine neuere Revision beziehen, werden zurückgestellt, bis diese Revision angewendet ist. Jede Datenoperation trägt die Revision, unter der sie entstand.
5. Praktische Vereinfachung: Studio-Änderungen erfolgen meist am MacBook. Optional kann ein Gerät als „Designer-Gerät" festgelegt werden.

### 3.4 Blobs

Binärdateien werden **nicht** über das Journal übertragen, sondern separat und inhaltsadressiert (SHA-256): Ein Gerät fragt fehlende Hashes ab und lädt sie nach. Gleiche Dateien werden nie doppelt übertragen; Übertragungen sind beliebig wiederholbar.

### 3.1 Umsetzung (ADR-0082) [FEST]

Das Zielbild ist umgesetzt: eigener Sync-Server `tools/forge-sync/sync-server.mjs` (Protokoll je Raum, nur anhängen, Dateien
nach SHA-256), Zusammenführen auf dem Gerät in `packages/data-engine/src/sync.ts`, Ablauf in `packages/app-service/src/sync-client.ts`.
Abweichungen vom Zielbild oben, bis auf Weiteres [OFFEN]:
- n:m-Felder werden als ganzes Feld nach LWW behandelt, nicht als Menge.
- Eindeutigkeitskonflikte werden zurückgestellt statt „beide behalten“.
- Umbauten von Beziehungen in der Definition werden nicht übertragen.
- HTML-Apps, Vorlagen und Einstellungen bleiben lokal.
- Keine Ende-zu-Ende-Verschlüsselung.

### 3.1a Abgleich mit Apple Kalender, Erinnerungen und Kontakten (ADR-0106, ADR-0108) [FEST]

Eigener Weg neben der Synchronisation: Ein Hilfsprogramm auf dem Mac (`tools/forge-apple/apple-bridge.mjs`) liest und schreibt über EventKit und Contacts,
CUONG OS plant (`packages/app-service/src/apple-sync.ts`) und führt je Feld gegen den zuletzt abgeglichenen Stand zusammen
(`_forge_external_link`). Die übernommenen Einträge sind gewöhnliche Änderungen im Journal und erreichen andere Geräte über die
Synchronisation. Der Abgleich selbst soll nur auf einem Gerät laufen. Kontakte haben bei Apple keinen Änderungszeitpunkt; ändern beide Seiten
dasselbe Feld, gilt dort Apple.

Alltagsbetrieb (ADR-0083) [FEST]: Jedes Gerät merkt sich neben der Position die op_id an dieser Stelle. Kennt der Server sie nicht mehr
(Datenordner zurückgespielt oder ersetzt), lädt das Gerät alles erneut hoch und holt von vorn ab. Eine als neue Datenbank geöffnete
Kopie bekommt eine eigene Geräte-ID; die Synchronisation ist dort aus. Betrieb auf dem Mac mini: `release/sync-server-mac-mini.md`.

## 4. Kandidaten für 0.8 (früher 0.7) (Spike S5)

| Kandidat | Prüffrage |
|---|---|
| Eigener Op-Log-Sync (Favorit) | Aufwand für Protokoll, Server, Tests realistisch? Vorbild: Actual Budget |
| PowerSync (selbst betrieben) | Kommt es mit dynamisch erzeugten Tabellen und Definitions-Sync zurecht? Lizenz der selbst betriebenen Variante? Postgres als zusätzliche Komponente akzeptabel? |
| ElectricSQL | Schreibpfad, Reife, Postgres-Abhängigkeit |
| cr-sqlite (CRDT-Erweiterung für SQLite) | Wartungsstand, WASM-Build, Verhalten bei Schemaänderungen |
| Zentraler Server ohne lokale Kopie (Variante A) | als Rückfallebene: dasselbe RPC-Protokoll über HTTPS |

Entscheidungskriterien in dieser Reihenfolge: Datenintegrität, Unterstützung für dynamisches Schema, Selbstbetrieb und Lizenz, Betriebsaufwand, Entwicklungsaufwand.
