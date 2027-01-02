# 11 – MVP-Funktionsumfang und Implementierungsreihenfolge

> **Stand 2026-12-07 · Version 0.6.0.** §1–§3 beschreiben den ursprünglichen Plan für 0.1 und bleiben als Nachweis stehen.
> Den tatsächlichen Stand und die neue Versionszählung enthält **§4** ([ADR-0056](../adr/0056-versionszaehlung-und-roadmap.md)).

## 1. Ziel des MVP (FORGE 0.1)

> Ein Anwender kann auf dem MacBook eine eigene App mit mehreren Tabellen und typisierten Feldern anlegen, Datensätze über automatisch erzeugte Formulare pflegen, sie in einer Tabellenansicht filtern und sortieren, die Struktur nachträglich **ohne Datenverlust** ändern und alles als **Backup und offenes JSON** exportieren und wiederherstellen. Dieselbe App läuft offline als PWA auf iPad und iPhone (jeweils eigener, lokaler Datenbestand).

Das MVP ist klein genug zum Fertigstellen und testet trotzdem alle **schwer umkehrbaren** Entscheidungen: Datenmodell, IDs, Definitionsformat, Migrationen, Journal, Persistenz auf Apple-Geräten, Backup-Format.

## 2. Umfang

### 2.1 Enthalten

| Bereich | Funktionen |
|---|---|
| Workspace | ein lokaler Workspace; Name; Speicherstatus (persistent ja/nein, Größe) |
| Apps | anlegen, umbenennen, archivieren; Icon und Farbe |
| Tabellen | anlegen, umbenennen, sortieren, archivieren; Primärfeld wählen |
| Feldtypen | `text`, `long_text`, `integer`, `decimal`, `currency` (eine Währung pro Feld), `percent`, `date`, `time`, `datetime`, `boolean`, `single_select`, `multi_select`, `email`, `phone`, `url` + Systemfelder `created_at`, `updated_at` |
| Feldeigenschaften | Pflicht, Standardwert, eindeutig, Validierung (min/max, Länge, Muster mit Meldung), Beschreibung |
| Strukturänderungen | Feld hinzufügen, umbenennen, archivieren/wiederherstellen, Typ ändern (verlustfreie Matrix + verlustbehaftet mit Vorschau), Optionen von Auswahlfeldern bearbeiten; Entwurf/Publish mit Migrationsplan |
| Formulare | automatisch erzeugt aus der Feldreihenfolge, einspaltig/zweispaltig, Pflichtfeld- und Validierungsanzeige, Tastaturbedienung |
| Ansichten | Tabellenansicht (virtuelles Scrollen), Spalten ein-/ausblenden und Breite, Sortierung (mehrstufig), Filter (Feld + Operator + Wert, verknüpft mit UND), Volltextsuche; gespeicherte Ansichten |
| Datensätze | anlegen, bearbeiten (Formular und Inline), löschen in Papierkorb, wiederherstellen, endgültig löschen; Undo der letzten Änderungen |
| Betriebsarten | Umschalter Studio/Runtime; Runtime kann Struktur nicht ändern |
| Vault | Backup-Paket (unverschlüsselt) erstellen und wiederherstellen; JSON-Export/-Import des gesamten Workspace; CSV-Export einer Ansicht; automatische Snapshots vor Migrationen |
| Plattform | **eine einzelne Datei `forge.html`** aus dem Vite-Build; optional `sw.js` + Manifest für die installierbare Offline-PWA, Hell/Dunkel, Deutsch, responsive (Runtime auf iPhone nutzbar; Studio für Desktop und iPad optimiert) |
| Technik | Monorepo, SQLite-WASM/OPFS im Worker, Journal + HLC + Tombstones, JSON-Schema v1, CI mit allen Testebenen |

### 2.2 Ausdrücklich nicht enthalten

Beziehungen (UI), Formeln, Dateien/Bilder, Adressen/Geo, weitere Ansichtstypen, Dashboards, Automationen, Berichte, Synchronisation, Verschlüsselung, Mehrsprachigkeit der Labels, KI, Standalone-Export, Mehrbenutzer.

Datenmodell und Definitionsschema sind für diese Funktionen **bereits vorbereitet** (Referenzspalten, Verknüpfungstabellen, Formel-AST, Blob-Tabelle, Journal), damit später keine Datenmigration nötig wird.

### 2.3 Abnahmekriterien

1. Die Fahrzeugverwaltung aus `schema/examples/` (ohne Beziehung und Formel) lässt sich im Studio nachbauen; der Export validiert gegen das JSON-Schema. *(Seit ADR-0056: Die Fahrzeugverwaltung ist nur noch Testdatensatz, kein Produktbestandteil.)*
2. 10 000 Datensätze: Öffnen der Tabellenansicht < 1 s, Filtern/Sortieren < 200 ms auf dem MacBook; auf dem iPhone flüssig bedienbar.
3. Typänderung `text → integer` mit 3 nicht konvertierbaren Werten: Vorschau zeigt genau diese 3; nach Bestätigung sind die Originalwerte in der archivierten Spalte erhalten.
4. Backup auf iPad erstellen, über die Dateien-App auf das MacBook bringen, dort als neuen Workspace wiederherstellen: identische Daten.
5. iPhone: Daten bleiben nach Neustart und nach 14 Tagen ohne Nutzung der installierten App erhalten (Spike S2).
6. `forge.html` ist die einzige Pflichtdatei, ≤ 3 MB, startet ohne Netzwerkanfrage und ist auf dem iPhone in < 2 s bedienbar.
7. Alle P0-Tests grün; keine `axe`-Verstöße der Stufe „serious".

## 3. Implementierungsreihenfolge

Jeder Schritt endet mit einem lauffähigen, getesteten Zustand. Die Reihenfolge ist so gewählt, dass **Risiken zuerst** geklärt werden und die UI erst auf einem geprüften Kern aufsetzt.

### Phase 0 – Spikes (Risiken klären, Code wird verworfen)

| Spike | Frage | Ergebnis |
|---|---|---|
| **S1** SQLite-WASM + OPFS | Funktioniert `opfs-sahpool` in Safari (macOS, iPadOS, iOS), Chrome, Firefox? Schreibrate, Größe, Verhalten nach Neustart? | `docs/spikes/S1-sqlite-opfs.md`, ADR-0011 bestätigt oder geändert |
| **S2** iOS-Persistenz | Bleiben Daten in installierter PWA dauerhaft? Wird `persist()` gewährt? Quoten? Export über Teilen-Dialog? | Entscheidung über Notwendigkeit einer nativen Hülle |
| **S3** Mehrere Tabs | Leader-Wahl per Web Locks, Verhalten des zweiten Tabs | Muster für 0.1 |
| **S6** Single-File | Startet ein eingebetteter Blob-Worker mit aus Bytes instanziiertem SQLite-WASM und `opfs-sahpool` in Safari (macOS, iPadOS, iOS), Chrome, Firefox? Verhalten unter `https://`, `localhost`, `file://`? Größe und Startzeit? | ADR-0021 bestätigt; Muster für Phase 1.1 |
| S4 (vor 0.2) Backup-Verschlüsselung | PBKDF2 vs. Argon2id vs. age im Browser | ADR-0017-Ergänzung |
| S5 (vor 0.7) Sync | siehe [06](06-persistenz-und-synchronisation.md) §4 | ADR-0013 final |

S1–S3 und S6 sind **Voraussetzung** für Phase 1. Stand und Testanleitung: [Spike-Bericht S1·S3·S6](../spikes/S1-S3-S6-sqlite-opfs-singlefile.md). S1 und S6 werden sinnvollerweise als **eine** Testseite gebaut, die selbst schon als Einzeldatei entsteht. Sie sind klein (je eine einzelne Testseite) und auf echten Geräten durchzuführen.

### Phase 1 – Fundament

**Stand 2026-11-28: Schritte 1.1–1.4 umgesetzt.** `pnpm run verify` führt die gesamte Prüfkette aus (siehe [10](10-teststrategie.md) §5). Ergebnis: 102 Tests (davon 17 Property-Tests), `forge.html` mit 160 KB, E2E in Chromium grün. Ergänzungen gegenüber dem Plan: Paket `@forge/foundation` (statt IDs/HLC in `ports`), vorkompilierter Schema-Validator ([ADR-0022](../adr/0022-vorkompilierter-schema-validator.md)). Nicht in Phase 1 enthalten und für Phase 2 vorgesehen: Diff und ID-Remapping von Definitionen.

| Schritt | Inhalt | Fertig, wenn |
|---|---|---|
| 1.1 | Monorepo, TypeScript strict, Vite **mit Single-File-Build von Anfang an**, Vitest, Playwright, ESLint mit Abhängigkeitsregeln, CI inkl. Single-File-Prüfung | leeres Paketgerüst baut zu `forge.html` und testet grün |
| 1.2 | `ports`, IDs (UUIDv7, Präfix-IDs), HLC, `ClockPort`/`RandomPort` | Unit- und Property-Tests |
| 1.3 | `definition`: Typen, JSON-Schema v1 (aus `schema/`), Validierung Stufe 1+2, Kanonisierung + Hash | Beispiel validiert; ungültige Varianten werden mit klaren Meldungen abgelehnt |
| 1.4 | `field-types`: Registry und MVP-Typen inkl. Konvertierungsmatrix | Rundreise-Property-Tests je Typ |

### Phase 2 – Data Engine

**Stand 2026-11-29: Phase 2 abgeschlossen (2.1–2.6).** 2.5 siehe [08](08-migrationen.md) §3.0; 2.6 siehe [05](05-module-und-schnittstellen.md) §3.2a. Plattformschema 2 (clientOpId, Entwürfe) wird beim Öffnen bestehender Workspaces automatisch migriert. Statt `adapter-sqlite-node` läuft dasselbe SQLite-WASM wie im Browser auch in Node (`@forge/adapter-sqlite-wasm`). Der Property-Test aus 2.4 hat einen echten Fehler gefunden (Sortierung nach Einfachauswahl stellte leere Werte bei absteigender Reihenfolge nach vorn) – behoben.

| Schritt | Inhalt | Fertig, wenn |
|---|---|---|
| 2.1 | `adapter-sqlite-wasm` (Node), Plattformmigration 1 (`init`) | Tabellen `_forge_*` werden angelegt, `user_version` gesetzt |
| 2.2 | DDL-Generator: Definition → `CREATE TABLE`, Indizes, lesbare Views | generierte Schemas für Fixtures stimmen |
| 2.3 | Commands + Journal + Tombstones in Transaktionen | CRUD-Integrationstests; Rollback-Tests |
| 2.4 | Query-Compiler (Filter, Sortierung, Suche, Paginierung) | Property-Test: Ergebnis = Referenzimplementierung in JS |
| 2.5 | Diff + Migrationsplaner + Ausführung (inkl. Tabellen-Neuaufbau, Schattenspalten) | Property-Test: zufällige Definitionsfolgen migrieren ohne Datenverlust |
| 2.6 | `app-service` mit Rechteprüfung Studio/Runtime, Events, Undo | Integrationstests über die öffentliche Schnittstelle |

### Phase 3 – Browser-Laufzeit

**Stand 2026-11-28: als benutzbare Vorschau vorgezogen** (auf Wunsch des Anwenders, „HTML-Datei erstellen“). `forge.html` (≈ 1,1 MB) enthält SQLite-WASM mit OPFS im Worker, die Data Engine und eine Runtime-Oberfläche (Tabellenansicht, Suche, Sortierung, Papierkorb, automatisches Formular, Pflichtfeld- und Eindeutigkeitsprüfung). Beim ersten Start wird die Beispiel-App „Fahrzeugverwaltung“ installiert. Seit dem Folgeschritt enthalten: **Backup, Prüfung, Wiederherstellung, CSV-Export** (3.3, siehe [09](09-backup-und-wiederherstellung.md) §0). Noch **nicht** enthalten: Studio, Service Worker, Verschlüsselung. Die Anwendungslogik im Worker ist vorläufig (Schuld D9) und wird durch `app-service` (2.6) ersetzt. E2E prüft Anlegen, Pflichtfeld, Eindeutigkeit, Neuladen (Persistenz), zweiten Tab und Papierkorb.

| Schritt | Inhalt | Fertig, wenn |
|---|---|---|
| 3.1 | `adapter-sqlite-wasm` im Worker + `rpc` | dieselben Integrationstests laufen im Browser (Playwright) |
| 3.2 | `forge-web`: Shell, Leader-Tab, eingebetteter Worker und WASM; optionale `sw.js` + Manifest | `forge.html` offline startbar; mit `sw.js` als Home-Bildschirm-App installierbar |
| 3.3 | `vault`: Snapshot, Backup-Paket, JSON-Export/-Import, CSV-Export, Restore-Ablauf | Rundreise-Tests grün, auch im Browser |

### Phase 4 – Oberfläche

**Stand 2026-11-30: Studio-Grundgerüst umgesetzt (Teile von 4.1–4.4).** Hülle mit Seitenleiste (Anwendungen, „Neue App“, „Daten & Sicherung“), Umschalter Daten/Studio je App, Tabellen- und Felddesigner (anlegen, umbenennen, Pflicht/eindeutig, Typ ändern nur in verträgliche Typen, Skala/Währung, Auswahloptionen mit stabilen IDs, archivieren, löschen, Reihenfolge), Entwürfe mit sofortiger Speicherung, Veröffentlichen-Dialog mit Plan, Vorschau betroffener Werte und Bestätigungspflicht, Schnappschüsse. Bearbeitungslogik in `@forge/studio-core` (rein, Property-Test: zufällige Folgen sind gültig und veröffentlichbar). Gestaltung angelehnt an Studio 0.9 ([Vergleich](../vergleich/forge-studio-0.9.md)). **Offen in Phase 4:** Formular- und Ansichtsdesigner, `ui-kit` als eigenes Paket, Tastaturkürzel, `axe`-Prüfung, Test auf Apple-Geräten.

| Schritt | Inhalt | Fertig, wenn |
|---|---|---|
| 4.1 | `ui-kit`: Tokens, Typografie, Hell/Dunkel, Grundkomponenten, Fokus- und Tastaturkonzept | Komponentenübersicht, `axe` grün |
| 4.2 | `runtime-ui`: App-Navigation, Tabellenansicht, Formular, Detailansicht, Papierkorb | E2E: Datensätze pflegen |
| 4.3 | `studio-ui`: App-/Tabellen-/Felddesigner, Publish-Dialog mit Migrationsplan und Vorschau | E2E: Struktur ändern ohne Datenverlust |
| 4.4 | Einstellungen: Speicherstatus, Backups, Erinnerungen | |
| 4.5 | Feinschliff, mobile Runtime-Oberfläche, Geräte-Checkliste | Abnahmekriterien §2.3 erfüllt → **Release 0.1** |

## 4. Stand und Versionsplan (seit 2026-12-07, ADR-0056)

### 4.1 Neue Versionszählung

[FEST] Gebaut wurde nach Bedarf in Stufen, nicht in Versionsreihenfolge. Die Versionsnummer folgt deshalb dem erreichten Umfang:
**Der Stand vom 2026-12-07 ist 0.6.0** – alles aus dem ursprünglichen Plan bis einschließlich 0.6 (Dashboards) ist vorhanden, bis auf die in §4.3 genannten Lücken.
Die Automationen aus dem alten 0.8 sind vorgezogen. Die Stabilitätszusage aus ADR-0049 gilt unverändert für alle Formate ab 0.1.0.

### 4.2 Was vorhanden ist (geprüft am 2026-12-07 gegen `main`)

| Alter Plan | Inhalt | Stand | Nachweis |
|---|---|---|---|
| 0.1 | MVP: Apps, Tabellen, Feldtypen, Studio mit Migrationsplan, Formular, Tabellenansicht, Papierkorb, Undo, Backup, JSON, CSV | ✅ | Feature-Katalog, Bereiche Daten, Studio, Sicherung |
| 0.2 | Verschlüsselte Backups, Datei- und Bildfelder | ✅ | ADR-0029, ADR-0016, Dokumententresor |
| 0.3 | Beziehungen n:1, Löschregeln, Beziehungsdesigner, Rückverweise; Beziehungen lösen und umhängen | ✅ | Bereich Verknüpfungen, ADR-0055 |
| 0.4 | Ansichten: Tabelle, Liste, Karten, Galerie, Kanban, Kalender, Zeitleiste, Gantt, Graph; Formular- und Ansichtsdesigner | ✅ | Bereich Ansichten |
| 0.5 | Formeln mit exakter Arithmetik, über Verknüpfungen, ZÄHLENWENN/SUMMEWENN | ✅ | Bereich Formeln |
| 0.6 | Dashboards mit Filtern, Zeiträumen, Designer | ✅ | Bereich Dashboards |
| 0.8 (vorgezogen) | Automationen: angelegt/geändert/zeitgesteuert → Felder setzen, Eintrag anlegen, Webhook | ✅ | ADR-0051 |
| 0.8 (vorgezogen) | Node-RED-Anbindung **ohne Server**: REST-API über das lokale Relay, Webhooks | ✅ | ADR-0047, ADR-0051, ADR-0056 |
| 0.9 (teilweise) | Export/Import JSON, CSV, Markdown; Vorlagen | ✅ | ADR-0044, ADR-0045 |
| – (zusätzlich) | Persönliches CRM, HTML-Apps, Wiki-Seiten, Zeitstrahl, Mind, Systemzustand, Mehrfachbearbeitung, Studio-Tabellen aus CSV, Feature-Katalog | ✅ | ADR-0035, -0050, -0054, -0055, Katalog |

### 4.3 Lücken aus 0.1–0.6

| Lücke | Stand im Code | eingeplant |
|---|---|---|
| Gerätetest iPhone/iPad/Mac (Abnahme 0.1 Nr. 2, 4, 5, 6; Spikes S2, S4b) | Checkliste `docs/geraetetest-0.1.md` | 0.6.x |
| ~~Verknüpfungen n:m~~ | ✅ vorgezogen für Life OS (ADR-0057): Lesen, Schreiben, Filter, Studio, Formular, Import/Export | erledigt |
| Feldtyp Rollup | gesperrt (`notYetSupported`, „ab 0.7“) – inzwischen umgesetzt (ADR-0087) | 0.7 |
| Feldtyp Autonummer | gesperrt („ab 0.7“) | 0.7 |
| Feldtypen Adresse und Geo, Kartenansicht | Speicherformat vorhanden, gesperrt („ab 0.7“) | 0.7 |
| `forge-cli` (Backup prüfen, Export ohne Browser) | fehlt | 0.9 |
| Analyse des Grist-Formats | kein Spike-Bericht | entfällt [EMPFEHLUNG]: Datenmodell hat sich bewährt |

### 4.4 Versionsplan ab 0.6 (seit 2027-01-02, ADR-0114)

[FEST] Der Plan aus ADR-0056 (0.7 Datenmodell, 0.8 Synchronisation, 0.9 Integrationen, 1.0 KI) wurde durch
[ADR-0099](../adr/0099-versionsplan-2027.md) und dieser durch [ADR-0114](../adr/0114-versionsplan-2027-drei-spruenge.md) ersetzt.
Ausführlich mit Freigabekriterien: [Roadmap 2027](../roadmap-2027.md).

| Version | Richtwert | Inhalt |
|---|---|---|
| **0.7** | Januar 2027 | Gerätetest (`docs/geraetetest-0.7.md`) auf den eigenen Geräten, jetzt mit Anwendungsserver; Befunde beheben |
| **0.8** | Februar | CUONG OS arbeitet auch, wenn es geschlossen ist: Mitteilungen auf dem iPhone, Apple-Abgleich auf dem Server, Tagesübersicht; umgesetzt (ADR-0115), Nachweis auf echten Geräten offen |
| **0.9** | März | Härtung: Updates mit alten Datenbanken, Integritätsprüfung, Server und Hintergrundarbeit, Benutzerhandbuch |
| **1.0** | Ende März | Freigabe |
| **1.1** | April–Juni | Ein Eingang für alles, Bedienung mit dem Daumen |
| **1.2** | Juli–September | Mehrere Personen mit eigenen Anmeldungen und Rechten |
| **1.3–2.0** | Oktober–Dezember | Planung im Alltag, Rückblicke |

[FEST] Zurückgestellt ohne Termin: Ende-zu-Ende-Verschlüsselung des Syncs, KI-Ausbau, Offline-Arbeit mit dem Anwendungsserver,
`forge-cli`, Node-RED-Baustein, Integrations-API auf dem Sync-Server, Autonummer, Adresse und Geo (Meldung „geplant nach 1.0“).
Die Spalte „Ziel“ in §4.3 zeigt den Stand vor ADR-0099.

[FEST] Es gibt **keinen Referenzfall** als App mehr (die frühere „Immobilienverwaltung“ entfällt, ADR-0056). Abnahme jeder Version sind der Feature-Katalog mit seinen Nachweisen,
die Kompatibilitäts-Fixtures (ADR-0049) und der Gerätetest. Die Fahrzeugverwaltung unter `schema/examples/` bleibt ausschließlich **Testdatensatz**.

Die Datenbank-Stufen DB1–DB6 mit Reihenfolge und offenen Entscheidungen stehen in [Dokument 13](13-roadmap-datenbank.md).

### 4.5 Ursprünglicher Plan (zum Vergleich, überholt)

| Version | Handover | damals angepasst |
|---|---|---|
| 0.2 | SQLite, Abstraktion, Backup, Versionierung, Migrationen | verschlüsselte Backups, Blob-Store mit Datei-/Bildfeldern, `forge-cli`, Grist-Formatanalyse |
| 0.3 | Beziehungen | unverändert |
| 0.4 | View Engine | plus Adresse/Geo |
| 0.5 | Formeln | unverändert |
| 0.6 | Dashboards | unverändert |
| 0.7 | Multi-Device | Sync-Technologie nach Spike S5 |
| 0.8 | Automation Engine | plus Node-RED-Anbindung mit Server aus 0.7 |
| 0.9–1.0 | Export, KI | unverändert |
