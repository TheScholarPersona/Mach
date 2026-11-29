# 08 – Migrationsstrategie

Es gibt **drei getrennte Arten von Migration**. Sie dürfen nicht vermischt werden.

| Art | Was ändert sich? | Auslöser | Mechanismus |
|---|---|---|---|
| **M1 Plattformmigration** | Tabellen `_forge_*` | neue FORGE-Version | nummerierte SQL-Migrationen, `PRAGMA user_version` |
| **M2 Formatmigration** | Struktur des Definitions-JSON (`formatVersion`) | neue FORGE-Version | reine Upgrader-Funktionen `vN → vN+1` |
| **M3 Schemamigration** | Fachtabellen des Anwenders | Publish im Studio, Import, KI | Diff → Migrationsplan → Bestätigung → Transaktion |

## 1. M1 – Plattformmigrationen

- Liste `PLATFORM_MIGRATIONS` in `packages/data-engine/src/platform/migrations.ts` (SQL als Text in TypeScript, damit es ohne Dateizugriff in die Einzeldatei gebündelt wird). Einmal veröffentlicht, wird eine Migration **nie geändert**.
- Beim Öffnen: `user_version` lesen; ist sie kleiner als die Version des Codes, werden alle ausstehenden Migrationen **in einer Transaktion** ausgeführt – vorher wird automatisch ein Snapshot angelegt.
- Ist `user_version` **größer** als die Version des Codes (Datei von neuerer FORGE-Version): nur lesend öffnen, Hinweis anzeigen.
- Jede Migration hat einen Test, der eine Fixture-Datenbank der Vorversion migriert und das Ergebnis prüft.

## 2. M2 – Formatmigrationen

```ts
type Upgrader = (def: unknown) => unknown;   // rein, deterministisch, ohne I/O
const upgraders: Record<number, Upgrader> = { 1: v1ToV2, 2: v2ToV3 };
```

- Beim Laden wird eine Definition durch alle Upgrader bis zur aktuellen Version geführt. Die gespeicherte Revision bleibt unverändert; beim nächsten Publish entsteht eine Revision im neuen Format (`source = 'upgrade'`).
- Für jede veröffentlichte `formatVersion` liegen Beispiel-Definitionen in `tests/fixtures/definitions/vN/`. Sie werden in CI hochmigriert und validiert. **Fixtures werden nie gelöscht.**

## 3. M3 – Schemamigrationen (Nutzerdaten)

### 3.0 Umsetzungsstand (2026-11-29)

Umgesetzt in `packages/data-engine/src/migration/` (`planMigration`, `applyMigration`). Abweichungen und Präzisierungen gegenüber dem Entwurf unten:

- **Typänderung ohne Tabellen-Neuaufbau:** alte Spalte wird zur Schattenspalte `c_<fieldId>__r<Ausgangsrevision>` umbenannt, die neue Spalte angelegt und mit `convertValue` befüllt. Gab es keine Verluste, wird die Schattenspalte sofort entfernt. Einfacher und weniger fehleranfällig als der zwölfschrittige Neuaufbau.
- **Indizes werden deklarativ abgeglichen** (Soll aus der Definition gegen Ist in `sqlite_schema`), statt einzelne Index-Schritte zu planen.
- **Plan wird in der Schreibtransaktion neu berechnet** und gegen die Bestätigungen geprüft. Ändern sich Daten oder Revision zwischen Vorschau und Ausführung, wird abgebrochen (`migration.unconfirmed`, `migration.concurrent`, `migration.draft_changed`).
- **Umwandlungen erzeugen keine Journal-Einträge je Datensatz**; der Plan steht im Journal-Eintrag `definition.publish` und in `_forge_schema_migration` und ist auf anderen Geräten deterministisch wiederholbar.
- Noch nicht unterstützt (klare Fehlermeldung): Änderung/Entfernen von Beziehungen und Referenzfeldern (ab 0.3), Wechsel zwischen gespeicherten und berechneten Feldern.
- Tests: 8 Einzelfälle (inkl. Rollback mitten in der Migration) und ein Property-Test über zufällige Änderungsfolgen (Werte, Spalten, Integrität, Views; bei Blockade: exakt unveränderter Zustand).

### 3.1 Ablauf

```mermaid
flowchart LR
  D[Entwurf] --> V{Validierung<br/>Stufe 1+2}
  V -- Fehler --> D
  V -- ok --> P[Diff zur aktiven Revision<br/>→ Migrationsplan]
  P --> A[Analyse auf echten Daten<br/>betroffene / verlustbehaftete Zeilen]
  A --> C{destruktiv oder<br/>verlustbehaftet?}
  C -- ja --> K[Bestätigungsdialog<br/>mit Vorschau]
  C -- nein --> S
  K -- bestätigt --> S[Snapshot]
  S --> T[Transaktion:<br/>DDL + Datenkonvertierung +<br/>neue Revision + Journal]
  T -- Fehler --> R[Rollback,<br/>alter Stand bleibt]
  T -- ok --> E[Event definition.published,<br/>Views neu erzeugen]
```

### 3.2 Einstufung der Änderungen

| Änderung | DDL | Einstufung | Bemerkung |
|---|---|---|---|
| Label, Beschreibung, Key, Reihenfolge, Farben ändern | keines | sicher | wegen ID-basierter Namen |
| Tabelle anlegen | `CREATE TABLE` | sicher | |
| Feld hinzufügen | `ALTER TABLE ADD COLUMN` | sicher | optional mit Standardwert befüllen |
| Feld archivieren | keines | sicher | Spalte und Werte bleiben, Feld ist ausgeblendet, wiederherstellbar |
| Tabelle archivieren | keines | sicher | |
| Pflichtfeld setzen | keines | sicher, mit Warnung | leere Altwerte werden gemeldet |
| Eindeutigkeit setzen | `CREATE UNIQUE INDEX … WHERE _deleted_at IS NULL` | sicher | scheitert mit Liste der Duplikate, bevor etwas geändert wird |
| Auswahloption entfernen | keines | sicher | Option wird archiviert; Werte bleiben, werden markiert |
| Typänderung verlustfrei (z. B. `integer → decimal`, `text → long_text`, `single_select → multi_select`) | Tabellen-Neuaufbau | sicher | |
| Typänderung verlustbehaftet (z. B. `text → integer`, `decimal(4) → decimal(2)`) | Tabellen-Neuaufbau | **verlustbehaftet** | Vorschau: Anzahl und Beispiele nicht konvertierbarer Werte; Originalwerte bleiben in archivierter Spalte erhalten |
| Feld endgültig löschen (*purge*) | `ALTER TABLE DROP COLUMN` | **destruktiv** | nur für archivierte Felder; Eingabe des Feldnamens zur Bestätigung |
| Tabelle endgültig löschen | `DROP TABLE` | **destruktiv** | nur für archivierte Tabellen ohne eingehende Referenzen |
| Beziehungsart ändern (n:1 ↔ n:m) | neue Spalte/Verknüpfungstabelle, Daten kopieren | verlustbehaftet bei n:m → n:1 | |

### 3.3 Regeln

1. **Erst archivieren, dann löschen.** Es gibt keinen Weg, mit einem einzigen Schritt Daten zu vernichten. Endgültiges Löschen ist ein eigener, späterer Publish.
2. **Verlustbehaftete Typänderungen behalten das Original:** Der alte Wert wird in eine archivierte Schattenspalte `c_<fieldId>__r<revision>` verschoben. Erst ein späteres *purge* entfernt sie.
3. **Tabellen-Neuaufbau** folgt dem von SQLite dokumentierten Verfahren (neue Tabelle anlegen, Daten kopieren, alte löschen, umbenennen, Indizes und Views neu anlegen, `foreign_key_check`), vollständig in einer Transaktion.
4. Jeder Plan wird mit dem Hash des Entwurfs gebunden. Ändert sich der Entwurf nach der Planung, ist der Plan ungültig.
5. Pläne und Bestätigungen werden in `_forge_schema_migration` gespeichert (Nachvollziehbarkeit).
6. **Rücknahme:** Jede Migration ist durch Wiederherstellen des automatisch angelegten Snapshots umkehrbar. Zusätzlich lassen sich sichere Schritte durch erneutes Veröffentlichen der Vorgängerrevision zurücknehmen (Archivierung statt Löschung macht das möglich).

### 3.4 Konvertierungsmatrix

Die erlaubten Typänderungen und ihre Verlusteigenschaften stehen als Tabelle in `field-types/conversions.ts` und werden in der Dokumentation daraus generiert. Nicht aufgeführte Kombinationen sind verboten; der Nutzer muss dann ein neues Feld anlegen und Werte manuell oder per Formel übertragen.
