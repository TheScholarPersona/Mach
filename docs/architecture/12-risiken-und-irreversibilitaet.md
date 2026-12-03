# 12 – Risiken, technische Schulden und Irreversibilität

## 1. Welche Entscheidungen sind schwer umkehrbar?

Die Kosten einer späteren Umkehr hängen fast nie von der Technologie ab, sondern davon, **ob bereits Nutzerdaten in einem Format gespeichert sind**. Deshalb sind alle Entscheidungen, die das Speicherformat betreffen, kritisch – auch wenn sie im MVP unscheinbar wirken.

| Entscheidung | Umkehrkosten | Warum | Absicherung |
|---|---|---|---|
| **ID-Schema** (zufällige, stabile IDs; UUIDv7 für Datensätze) | **sehr hoch** | IDs stehen in allen Daten, Verweisen, Formeln, Backups, auf anderen Geräten | jetzt richtig festlegen ([ADR-0006](../adr/0006-stabile-ids.md)) |
| **Darstellung von Geld und Dezimalzahlen** | **sehr hoch** | Gleitkommawerte lassen sich nicht verlustfrei zurückrechnen | skalierte Ganzzahlen ab dem ersten Datensatz ([ADR-0007](../adr/0007-geld-und-dezimalzahlen.md)) |
| **Tombstones, HLC, Journal** | **hoch** | Nachrüsten erfordert Annahmen über die Vergangenheit („wann wurde das gelöscht?") | ab 0.1 ([ADR-0010](../adr/0010-aenderungsjournal-und-sync-vorbereitung.md)) |
| **Definitionsformat** | hoch | gespeicherte Revisionen, Exporte, Vorlagen | `formatVersion` + Upgrader-Kette, JSON-Schema ([ADR-0008](../adr/0008-app-definitionen-als-versioniertes-json.md)) |
| **Formelsprache** (Syntax und Semantik) | hoch | Nutzerformeln verlassen sich auf Verhalten (z. B. Rundung, leere Werte) | AST speichern, `languageVersion`, Semantik vor 0.5 spezifizieren ([ADR-0014](../adr/0014-formel-engine.md)) |
| **Hybrides Datenmodell** | hoch | Wechsel auf generisches Modell oder umgekehrt = Umbau der Data Engine + Datenmigration | Data Engine kapselt alles; UI kennt nur Query-AST ([ADR-0003](../adr/0003-hybrides-datenmodell.md), [ADR-0019](../adr/0019-query-ast-statt-sql.md)) |
| **Eine DB pro Workspace** | mittel-hoch | Aufteilen bricht Fremdschlüssel über Apps | Export einzelner Apps als Funktion statt als Speicherprinzip ([ADR-0005](../adr/0005-eine-datenbank-pro-workspace.md)) |
| **Backup-Format** | mittel-hoch | alte Backups müssen über Jahrzehnte lesbar bleiben | dokumentiert, redundant (SQLite + JSON), Fixtures ([ADR-0017](../adr/0017-backup-format.md)) |
| **Zeitdarstellung** (UTC, ISO-Text) | mittel | Umrechnung möglich, aber fehleranfällig bei Datum ohne Zeit | `date` ohne Zone, `datetime` immer UTC |
| **SQLite selbst** | mittel | Dateiformat stabil bis mindestens 2050 zugesagt; Wechsel über JSON-Export möglich | JSON-Export als zweites Format |
| **Sync-Technologie** | mittel, solange hinter `SyncPort` | hoch, falls Datenmodell an eine Sync-Lösung angepasst wird | Entscheidung erst 0.7; Datenmodell bleibt neutral |
| **UI-Framework** | mittel | betrifft nur UI-Pakete | Kern frameworkfrei, Lint-Regeln |
| **PWA vs. native Hülle** | gering | Kern läuft in beiden | `StoragePort`, `rpc` |
| **Physische Tabellen- und Spaltennamen** | gering | nur interne Namen; lesbare Views sind die öffentliche Sicht | IDs, nicht Labels |

## 2. Risiken

Wahrscheinlichkeit (W) und Auswirkung (A): H hoch, M mittel, N niedrig.

| # | Risiko | W | A | Gegenmaßnahme | Frühwarnung |
|---|---|---|---|---|---|
| R1 | **Datenverlust im Browserspeicher auf iOS** (Räumung, Bug, iOS-Update) | M | H | Spike S2; Backup-Erinnerungen; sichtbarer Backup-Status; native Hülle als Plan B; ab 0.7 Server-Kopie | `persist()` abgelehnt, Quote niedrig |
| R2 | **Umfang**: Das Handover beschreibt ein Produkt in der Größenordnung von Airtable + Retool + Notion | H | H | strenges MVP; jede Version mit eigenem Nutzen; Funktionen streichen statt verschieben | Version dauert mehr als doppelt so lange wie geplant |
| R3 | **Eigenbau der Synchronisation** unterschätzt | M | H | Vorbereitung im Datenmodell; Spike S5; Vorbild Actual Budget; strikte Tests mit simulierten Netzen | |
| R4 | **Migrationsfehler zerstört Daten** | N | H | Archivieren statt Löschen; Schattenspalten; Snapshot vor jeder Migration; Property-Tests | |
| R5 | `opfs-sahpool` hat Einschränkungen (ein Tab, Dateigröße, Leistung) | M | M | Leader-Tab; Fallback `wa-sqlite`; Port-Abstraktion | Spike S1 |
| R6 | **Formelsemantik** wird nachträglich geändert und bricht bestehende Formeln | M | M | Spezifikation vor 0.5; `languageVersion`; Golden-Tests | |
| R7 | **Autonummern** kollidieren bei Offline-Anlage auf mehreren Geräten | H (ab 0.7) | M | Autonummer ist nur Anzeigewert, nie Schlüssel; Vergabe mit Gerätepräfix oder durch Server; als bekannte Einschränkung dokumentieren | |
| R8 | **Abhängigkeit vom UI-Framework** | N | M | Kern UI-frei; Lint | |
| R9 | **Abhängigkeit von einem LLM-Anbieter** | N | N | `AIPort`; KI nur für Entwürfe | |
| R10 | **Wartbarkeit durch andere LLMs**: Code wird inkonsistent, wenn verschiedene Modelle ohne Kontext weiterentwickeln | M | M | ADRs, diese Dokumente, `CLAUDE.md`/`AGENTS.md` mit Regeln, Lint, strikte Typen, Tests als Spezifikation | Lint-Ausnahmen nehmen zu |
| R11 | **Leistung** großer Tabellen auf dem iPhone | M | M | Paginierung im SQL, virtuelles Scrollen, Indizes; Leistungsbudgets in CI | Benchmarks |
| R12 | **Unique-Constraints** und Synchronisation widersprechen sich | M | N | Unique nur lokal erzwungen, nach Sync als Warnung | |
| R13 | **Lizenzänderung** einer Abhängigkeit | N | M | wenige Abhängigkeiten, alle hinter Wrappern; Lizenzprüfung in CI | |
| R15 | **Node-RED-Flows** schreiben fehlerhaft oder in Schleifen Daten, oder ihre Logik geht verloren, weil sie nicht im FORGE-Backup ist | M | M | nur Commands mit Validierung; `actor`/`origin` gegen Schleifen; Rate-Limit pro Token; `flows.json` in Git; Undo über Journal | ungewöhnlich viele Änderungen durch `integration:*` |
| R16 | **Einzeldatei** stößt an Grenzen: Blob-Worker/OPFS oder WASM aus Bytes in Safari unzuverlässig, Datei zu groß, Start zu langsam | M | M | Spike S6 vor Phase 1; Größen- und Startzeitbudget in CI; Komprimierung; Fallback `wa-sqlite` | Budget überschritten |
| R17 | **Daten scheinbar verschwunden**, weil `forge.html` von einer anderen Adresse geöffnet wird (OPFS ist an den Ursprung gebunden) | M | H | Speicherort sichtbar anzeigen; Hinweis bei leerem Workspace; Umzug nur per Backup-Paket ([ADR-0021](../adr/0021-single-file-build.md) §4) | |
| R14 | **Ein Anwender, kein Review**: Fehler in Architekturentscheidungen fallen spät auf | M | M | ADRs mit Alternativen; Spikes; Abnahmekriterien pro Version | |

## 3. Bewusst eingegangene technische Schulden

Diese Vereinfachungen sind gewollt. Sie werden hier festgehalten, damit sie später gezielt abgebaut werden können.

| # | Schuld | Eingegangen in | Abbau geplant |
|---|---|---|---|
| D1 | Nur ein Tab kann schreiben; weitere Tabs zeigen einen Hinweis | 0.1 | bei Bedarf (BroadcastChannel-Proxy zum Leader) |
| D2 | ~~Keine Verschlüsselung der Backups~~ – **abgebaut**: Backups wahlweise mit Passwort oder Schlüssel im Format age ([ADR-0029](../adr/0029-verschluesselte-backups-age.md)); ohne Einrichtung weiterhin unverschlüsselt, der Systemzustand weist darauf hin | 0.1 | erledigt 2026-11-30 |
| D3 | Pflichtfelder nur in der Anwendungsschicht geprüft, nicht immer per `NOT NULL` | 0.1 (bewusst, dauerhaft) | – |
| D4 | Volltextsuche über `LIKE` statt FTS5 | 0.1 | 0.4 (FTS5, falls im WASM-Build enthalten) |
| D5 | Ein Workspace pro Installation | 0.1 | 0.2 |
| D6 | Formeln werden bei jeder Abfrage berechnet (kein Cache) | 0.5 | bei Leistungsbedarf (Cache-Spalten) |
| D7 | Mehrwährung nicht unterstützt | 0.1 | bei Bedarf (Zusatzspalte Währung) |
| D8 | ~~Undo nur innerhalb der Sitzung~~ – **abgebaut**: Rückgängig über das Journal, dauerhaft, mit Konfliktprüfung (`app-service`) | 0.1 | erledigt 2026-11-29 |
| D9 | ~~Vorläufige Anwendungsschicht im Worker~~ – **abgebaut**: Worker ist reine Verdrahtung zu `@forge/app-service`; dabei auch zwei SQL-Abfragen aus dem Worker entfernt (Regel 3) | Vorschau Phase 3 | erledigt 2026-11-29 |
| D11 | ~~Schnappschüsse nicht dauerhaft abgelegt~~ – **abgebaut**: `SnapshotPort` mit OPFS-Ablage (letzte 5), vor jeder Veröffentlichung und jedem Plattform-Update; Herunterladen und Wiederherstellen unter „Daten & Sicherung“ | 0.1 | erledigt 2026-11-30 |
| D10 | ~~Vorschau ohne Backup/Export~~ – **abgebaut** (Backup, Prüfung, Wiederherstellung, CSV) | Vorschau Phase 3 | erledigt 2026-11-28 |

## 4. Was diese Architektur nicht verhindert

Ehrlich festgehalten: Keine Architektur schützt vor diesen Punkten. Sie müssen organisatorisch gelöst werden.

- **Fehlende Backups.** FORGE kann erinnern, aber nicht erzwingen, dass Backups außer Haus liegen.
- **Zu großer Funktionsumfang.** Das größte Projektrisiko ist R2, nicht die Technik.
- **Plattformentscheidungen von Apple** (z. B. Einschränkungen für Web-Apps in einzelnen Regionen oder iOS-Versionen). Der Plan B ist die native Hülle; der Plan C ist der Server-Modus über dasselbe RPC-Protokoll.
