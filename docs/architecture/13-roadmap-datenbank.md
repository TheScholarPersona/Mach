# 13 – Roadmap Datenbank

Stand: 2026-12-07, Version 0.6.0. Ergänzt den Versionsplan in [Dokument 11, Abschnitt 4.4](11-mvp-und-implementierungsreihenfolge.md).
Grundlagen: [03 Datenmodell und SQLite](03-datenmodell-und-sqlite.md), [06 Persistenz und Synchronisation](06-persistenz-und-synchronisation.md),
[08 Migrationen](08-migrationen.md), [Lasttest](../benchmarks.md).

## 1. Ausgangslage

| Bereich | Stand | Nachweis |
|---|---|---|
| Speicher | SQLite-WASM im Worker, dauerhaft in OPFS; eine Datenbank je Arbeitsbereich; STRICT-Tabellen, physische Namen nur aus IDs | ADR-0003, -0005, Dok. 03 |
| Datenmodell | 22 Feldtypen nutzbar (einschließlich Formel); n:1 mit Löschregeln, n:m über Verknüpfungstabellen; Beträge exakt als Ganzzahl | ADR-0057, Feature-Katalog „Daten“, „Verknüpfungen“ |
| Gesperrte Feldtypen | Rollup, Autonummer, Adresse, Geo (Speicherformat festgelegt, Eingabe gesperrt) | `packages/field-types/src/registry.ts` |
| Formeln | werden **beim Lesen** berechnet, nicht gespeichert – daher nur „leer/nicht leer“ filterbar, in SQL nicht sortier- oder indexierbar | ADR-0014, `data-engine/src/formulas.ts` |
| Abfragen | JSON-AST → SQL nur in `data-engine`; Property-Test gegen TypeScript-Auswertung | ADR-0019 |
| Suche | FTS5 je Tabelle, über Trigger aktuell gehalten | ADR-0025 |
| Indexe | automatisch: Papierkorb, eindeutige Felder, Verknüpfungen; zusätzlich in der Definition (`indexes`) | `ddl.ts` |
| Verlauf | Journal jeder Änderung mit HLC und Feld-HLC (Sync-Vorbereitung); Rückgängig dauerhaft; Journal wächst unbegrenzt | ADR-0010 |
| Schemaänderungen | Migrationsplan mit Vorschau, Konvertierungsmatrix, Schnappschuss davor | Dok. 08 |
| Leistung | 50 000 Einträge: Liste 40 ms, Suche 30 ms, Import 12 s (≈ 240 µs je Zeile); iPhone/iPad ungemessen | `docs/benchmarks.md` |
| Mehrere Datenbanken | ✅ im Browser, Öffnen und Speichern als Datei (ADR-0061) | `database-registry.ts` |
| Zugriff von außen | nur bei geöffnetem CUONG OS (Relay, ADR-0047/-0060); kein CLI, kein Server | – |

## 2. Ziele [EMPFEHLUNG]

1. **Vollständiges Datenmodell**: Was die Speicherformate schon vorsehen, auch nutzbar machen.
2. **Rechnen in der Datenbank**: Formeln und Rollups filtern, sortieren und auswerten wie normale Felder.
3. **Wachstum ohne Pflegeaufwand**: 200 000 Einträge je Tabelle flüssig; Journal und Speicher begrenzt und sichtbar.
4. **Daten auch ohne Browser**: Prüfen, Exportieren und Abfragen über ein Werkzeug auf dem Rechner, später über einen Server.
5. **Mehrere Geräte** ohne Datenverlust – auf der Grundlage, die Journal und HLC seit 0.1 legen.

Unverändert gelten: SQL nur in `data-engine`, keine Gleitkommazahlen für Geld, jede Änderung als Command mit Journal,
veröffentlichte Migrationen und Fixtures bleiben unverändert, die Auslieferung bleibt eine einzelne Datei.

## 3. Stufen

### DB0 – Mehrere Datenbanken, Öffnen und Speichern als Datei ✅ (ADR-0061)

Erledigt: Datenbanken im Browser anlegen, wechseln, umbenennen, löschen; Datei (Backup-Format) als neue Datenbank öffnen; „Speichern unter …“
mit dem Namen der Datenbank im Dateinamen. Automatisch nachgeführte Datei nur in Chrome/Edge möglich – zurückgestellt (Anwender nutzt Safari).

### DB1 – Datenmodell vervollständigen (0.7)

| Baustein | Inhalt | Speicherformat | Umkehrkosten |
|---|---|---|---|
| **Autonummer** | fortlaufende Nummer je Tabelle mit Präfix und Stellen (z. B. „RE-0042“); beim Anlegen vergeben, nie neu vergeben | INTEGER; Zähler in Plattformtabelle | hoch, sobald Nummern nach außen gehen |
| **Rollup** | Wert über eine Verknüpfung zusammenfassen: Anzahl, Summe, Mittel, Min, Max, „alle erledigt“, Liste; auch über n:m | berechnet, siehe DB2 | gering |
| **Adresse** | strukturierte Eingabe (Straße, PLZ, Ort, Land), Suche und Filter je Teil | JSON (festgelegt) | gering |
| **Geo** | Koordinaten mit Eingabe, Abstand als Formel-Funktion | JSON `{lat, lon}` (festgelegt) | gering |
| **Kartenansicht** | Einträge mit Geo als Punkte | – | gering |
| **Feldübergreifende Prüfregeln** | z. B. „Ende ≥ Beginn“, „Betrag nur bei Status bezahlt“ – als Filter-AST, beim Speichern geprüft | Definition (Schemaänderung) | mittel |
| **Eindeutigkeit über mehrere Felder** im Studio | gibt es in der Definition (`indexes.unique`), fehlt in der Oberfläche | – | gering |

[OFFEN] **Autonummer mit mehreren Geräten (0.8):** Zwei Geräte vergeben offline dieselbe Nummer. Möglichkeiten: (a) Nummernkreis je Gerät,
(b) vorläufige Nummer, endgültig beim Abgleich, (c) Konflikt anzeigen. Muss **vor** der Freigabe von Autonummer entschieden werden (ADR).

[OFFEN] **Karte ohne Internet:** Kartenkacheln sind externe Ressourcen (Regel 10, Netz-Freigaben). Möglichkeiten: (a) Kacheln nur mit
ausdrücklicher Netz-Freigabe (z. B. OpenStreetMap), (b) einfache Umrisskarte eingebettet, ohne Straßen, (c) beides. [EMPFEHLUNG] (c).

### DB2 – Rechnen in der Datenbank (0.7)

| Baustein | Inhalt |
|---|---|
| **Formeln als SQL** | Teilmenge der Formelsprache (Arithmetik auf exakten Ganzzahlen, Text, Datum, WENN, Lookups n:1) direkt in SQL übersetzen; Filter, Sortierung, Gruppierung und Dashboards über Formelfelder. Formeln außerhalb der Teilmenge bleiben beim Lesen berechnet und sind dann nicht filterbar (Anzeige im Studio). |
| **Rollups als SQL** | korrelierte Unterabfrage bzw. Aggregat über Verknüpfung und Verknüpfungstabelle |
| **Gleichheitsprüfung** | Property-Test: SQL-Ergebnis = TypeScript-Auswertung (wie bei Filtern, ADR-0019) – Pflicht für jede übersetzte Funktion |
| **Zwischenspeicher nur bei Bedarf** | gespeicherte Ergebnis-Spalte (Dok. 03: „Cache-Spalte“) erst, wenn Messungen es verlangen; muss bei jeder Änderung der Quellen aktualisiert werden |

[EMPFEHLUNG] Erst übersetzen, dann zwischenspeichern: Eine übersetzte Formel ist immer aktuell; ein Zwischenspeicher braucht
Abhängigkeitsverfolgung über Tabellen hinweg und ist die häufigste Fehlerquelle solcher Systeme. Entscheidung per ADR.

### DB3 – Leistung und Wachstum (0.7.x)

| Baustein | Inhalt | Ziel |
|---|---|---|
| **Vorbereitete Anweisungen** im Adapter (Cache) | Import und Massenänderungen | Import ≤ 100 µs je Zeile |
| **Index-Vorschläge** | Systemzustand zeigt Felder, nach denen Ansichten oft filtern oder sortieren, und bietet einen Index an (Schemaänderung mit Vorschau) | – |
| **Lasttest mit 200 000 Einträgen** | in CI als gesonderter Lauf; Werte in `docs/benchmarks.md` | Liste, Suche, Filter < 150 ms |
| **Messung auf iPhone und iPad** | Gerätetest-Checkliste ergänzen | Zahlen statt Annahme |
| **Abfrageplan prüfen** | Test, der für Standardabfragen `EXPLAIN QUERY PLAN` gegen vollständige Tabellendurchläufe absichert | – |

### DB4 – Pflege und Verlauf (0.7.x)

| Baustein | Inhalt |
|---|---|
| **Journal begrenzen** | Einträge älter als einstellbar (Standard 1 Jahr) zusammenfassen: Rückgängig nur noch für jüngere Änderungen, Zeitstrahl zeigt ältere als Zusammenfassung. Mit Sync erst, wenn alle Geräte den Stand haben. |
| **Papierkorb leeren nach Frist** | einstellbar (Standard 90 Tage), als geplante Aufgabe mit Journal |
| **Speicherbericht** | Größe je App und Tabelle, Dateien, Journal, Suchindex; „Aufräumen“ (VACUUM) mit Vorschau |
| **Regelmäßige Prüfung** | `PRAGMA integrity_check` und Fremdschlüsselprüfung wöchentlich, Ergebnis im Systemzustand |
| **Stand zu einem Datum** | Eintrag oder Tabelle so anzeigen, wie sie an einem Tag war (aus dem Journal); nur lesen, Export möglich |

[OFFEN] Das Zusammenfassen des Journals ist die einzige Stufe, die Verlauf **unwiderruflich** entfernt. Nur mit ADR, Schnappschuss
vorher und ausdrücklicher Einstellung.

### DB5 – Daten ohne Browser (0.9, Teile vorziehbar)

| Baustein | Inhalt |
|---|---|
| **`cuong-cli`** (bisher `forge-cli`) | Node-Werkzeug ohne zusätzliche Abhängigkeiten: Backup prüfen, entschlüsseln, als JSON/CSV/Markdown exportieren, Statistik; nutzt dasselbe SQLite-WASM und `data-engine` |
| **Lesende Abfragen über das CLI** | Query-AST bzw. Tabellenschlüssel statt SQL; Ausgabe JSON – damit Agenten auch ohne geöffnetes CUONG OS lesen können |
| **Lesekopie für Auswertungen** | Export einer SQLite-Datei mit lesbaren Sichten (Tabellen- und Feldschlüssel als Namen) für Excel, Datasette, DuckDB – **nur in der Kopie**, die Arbeitsdatenbank bleibt bei ID-Namen (Regel 5) |

[EMPFEHLUNG] CLI mit Backup-Prüfung und Export vorziehen (geringes Risiko, nur lesend); schreibende Wege erst mit dem Server (DB6).

### DB6 – Mehrere Geräte und Server (0.8–0.9)

| Baustein | Inhalt |
|---|---|
| **Spike S5** | Sync-Technologie entscheiden (eigener Operations-Server vs. Bibliothek), ADR-0013 ersetzen oder bestätigen |
| **Operationen statt Dateien** | Journal-Einträge mit HLC austauschen; feldweises Zusammenführen über `_field_hlc` (Dok. 06, Abschnitt 3) |
| **Server** | eine Docker-Anwendung mit eigener SQLite-Datei (`node:sqlite` oder SQLite-WASM), versteht die Fachdaten nicht; Ende-zu-Ende-Verschlüsselung [OFFEN] |
| **Definitionen synchronisieren** | Veröffentlichungen als geordnete Folge; Migration auf jedem Gerät |
| **Dateien** | Blobs nach Prüfsumme, nur bei Bedarf übertragen |
| **Integrations-API auf dem Server** (0.9) | REST- und Agenten-API (ADR-0060) auch bei geschlossenem CUONG OS – dafür muss der Server die Daten lesen können; Widerspruch zur Ende-zu-Ende-Verschlüsselung per ADR klären |

## 4. Reihenfolge und Abhängigkeiten [EMPFEHLUNG]

| Schritt | Stufe | Version | Abhängig von | Aufwand |
|---|---|---|---|---|
| 1 | DB1 Adresse, Geo, Eindeutigkeit über mehrere Felder | 0.7 | – | klein |
| 2 | DB2 Formeln als SQL (Teilmenge) + Gleichheitstest | 0.7 | – | groß |
| 3 | DB1/DB2 Rollup | 0.7 | Schritt 2 | mittel |
| 4 | DB1 Feldübergreifende Prüfregeln | 0.7 | – | mittel |
| 5 | DB1 Autonummer | 0.7 | ADR zu Mehrgeräte-Vergabe | klein |
| 6 | DB1 Kartenansicht | 0.7 | ADR zu Kartenkacheln | mittel |
| 7 | DB3 Leistung, 200 000 Einträge, Gerätemessung | 0.7.x | Gerätetest | mittel |
| 8 | DB4 Speicherbericht, Prüfung, Papierkorb-Frist, Stand zu einem Datum | 0.7.x | – | mittel |
| 9 | DB5 `cuong-cli` (Backup prüfen, Export, lesende Abfragen) | 0.7.x | – | mittel |
| 10 | DB6 Spike S5 und Sync | 0.8 | Schritte 5, 8 | groß |
| 11 | DB4 Journal begrenzen | 0.8 | Sync-Regeln | klein |
| 12 | DB6 Integrations-API auf dem Server | 0.9 | Schritt 10 | groß |

Begründung der Reihenfolge: Rollup braucht die SQL-Übersetzung, sonst wäre es nur Anzeige. Autonummer und Journal-Begrenzung berühren
die Synchronisation und brauchen deren Regeln vorher. Das CLI ist unabhängig und liefert früh Nutzen (Backups außerhalb des Browsers prüfen).

## 5. Offene Entscheidungen

| Frage | Optionen | benötigt für |
|---|---|---|
| Autonummer mit mehreren Geräten | Nummernkreis je Gerät / vorläufig bis Abgleich / Konflikt anzeigen | Schritt 5 |
| Kartenkacheln | nur mit Netz-Freigabe / eingebettete Umrisskarte / beides | Schritt 6 |
| Formel-Zwischenspeicher | nie / nur bei Messbedarf | Schritt 2 |
| Journal-Aufbewahrung | unbegrenzt / einstellbar mit Zusammenfassung | Schritt 11 |
| Sync-Server liest Daten (für API bei geschlossenem CUONG OS) oder Ende-zu-Ende-verschlüsselt | lesend / verschlüsselt / wählbar je Arbeitsbereich | Schritte 10, 12 |

## 6. Abnahme je Stufe

Jede Stufe gilt als erledigt, wenn `pnpm run verify` grün ist, der Feature-Katalog die neuen Features mit Nachweisen führt, die Kompatibilitäts-Fixtures
(ADR-0049) unverändert bestehen und Schemaänderungen mit `pnpm gen` und neuem ADR erfolgt sind. Leistungsziele werden im Lasttest belegt.
