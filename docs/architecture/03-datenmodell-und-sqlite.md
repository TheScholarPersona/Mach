# 03 – Datenmodell und SQLite-Integration

Grundlage: [ADR-0003](../adr/0003-hybrides-datenmodell.md) (Hybrid), [ADR-0004](../adr/0004-sqlite-als-primaerer-speicher.md) (SQLite primär), [ADR-0005](../adr/0005-eine-datenbank-pro-workspace.md) (eine DB pro Workspace), [ADR-0006](../adr/0006-stabile-ids.md) (IDs), [ADR-0007](../adr/0007-geld-und-dezimalzahlen.md) (Geld), [ADR-0010](../adr/0010-aenderungsjournal-und-sync-vorbereitung.md) (Journal).

## 1. Überblick

Ein **Workspace** ist eine SQLite-Datei (`workspace.sqlite`) plus ein Blob-Verzeichnis. Die Datei enthält drei Arten von Tabellen:

| Präfix | Inhalt | Wer schreibt? |
|---|---|---|
| `_forge_*` | Plattform-Metadaten: Workspace, Apps, Definitionsrevisionen, Journal, Geräte, Migrationen, Blobs | nur `data-engine` |
| `t_<tableId>`, `l_<relationId>` | Fachdaten (eine Tabelle pro Nutzertabelle, Verknüpfungstabellen für n:m) | nur `data-engine` über Commands |
| `v_<appKey>__<tableKey>` | lesbare Views für Export und fremde Werkzeuge | wird bei jedem Publish neu erzeugt |

Die Namen physischer Objekte werden **ausschließlich aus stabilen IDs** abgeleitet, nie aus Labels oder Keys. Umbenennungen in der Oberfläche lösen daher kein DDL aus.

## 2. Plattformtabellen

```sql
-- Version des Plattformschemas: PRAGMA user_version (siehe 08-migrationen.md)

CREATE TABLE _forge_workspace (
  id            TEXT PRIMARY KEY,           -- wsp_…
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  format        TEXT NOT NULL DEFAULT 'forge.workspace',
  settings      TEXT NOT NULL DEFAULT '{}'  -- JSON
) STRICT;

CREATE TABLE _forge_device (
  id            TEXT PRIMARY KEY,           -- dev_…, je Installation
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  is_local      INTEGER NOT NULL CHECK (is_local IN (0,1))
) STRICT;

CREATE TABLE _forge_app (
  id                 TEXT PRIMARY KEY,      -- app_…
  key                TEXT NOT NULL UNIQUE,  -- lesbar, änderbar
  active_revision    INTEGER,               -- NULL = nie veröffentlicht
  draft_revision     INTEGER,
  archived_at        TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
) STRICT;

-- Unveränderliche Revisionen der App-Definition
CREATE TABLE _forge_app_revision (
  app_id          TEXT NOT NULL REFERENCES _forge_app(id),
  revision        INTEGER NOT NULL,
  format_version  INTEGER NOT NULL,         -- Version des Definitionsformats
  status          TEXT NOT NULL CHECK (status IN ('draft','published','superseded')),
  definition      TEXT NOT NULL,            -- kanonisches JSON
  sha256          TEXT NOT NULL,
  parent_revision INTEGER,
  created_at      TEXT NOT NULL,
  created_by      TEXT,                     -- Gerät oder Nutzer
  source          TEXT NOT NULL DEFAULT 'studio' CHECK (source IN ('studio','import','ai','template','upgrade')),
  PRIMARY KEY (app_id, revision)
) STRICT;

-- Ausgeführte Strukturmigrationen (Nutzerschema)
CREATE TABLE _forge_schema_migration (
  id              TEXT PRIMARY KEY,         -- mig_…
  app_id          TEXT NOT NULL,
  from_revision   INTEGER,
  to_revision     INTEGER NOT NULL,
  plan            TEXT NOT NULL,            -- JSON des Migrationsplans
  confirmed_steps TEXT NOT NULL DEFAULT '[]',
  snapshot_ref    TEXT,                     -- Verweis auf Snapshot vor der Migration
  applied_at      TEXT NOT NULL,
  hlc             TEXT NOT NULL
) STRICT;

-- Änderungsjournal: jede fachliche und strukturelle Änderung
CREATE TABLE _forge_journal (
  seq          INTEGER PRIMARY KEY,         -- lokal fortlaufend
  op_id        TEXT NOT NULL UNIQUE,        -- UUIDv7, global eindeutig (Idempotenz)
  hlc          TEXT NOT NULL,               -- hybride logische Uhr, sortierbar
  device_id    TEXT NOT NULL,
  actor        TEXT NOT NULL,               -- user:local | device:dev_… | integration:node-red | automation:aut_… (ADR-0020)
  tx_id        TEXT NOT NULL,               -- gruppiert Operationen einer Transaktion
  kind         TEXT NOT NULL,               -- record.insert | record.update | record.delete | record.restore | link.add | link.remove | definition.publish | …
  app_id       TEXT,
  table_id     TEXT,
  record_id    TEXT,
  payload      TEXT NOT NULL,               -- JSON: geänderte Felder (neu), ggf. alte Werte für Undo
  synced_at    TEXT                         -- NULL = noch nicht übertragen (ab 0.7)
) STRICT;
CREATE INDEX _forge_journal_record ON _forge_journal(table_id, record_id);
CREATE INDEX _forge_journal_hlc    ON _forge_journal(hlc);

-- Metadaten zu Binärdateien (Inhalt liegt im Blob-Store)
CREATE TABLE _forge_blob (
  sha256       TEXT PRIMARY KEY,            -- Inhaltsadresse
  size         INTEGER NOT NULL,
  mime_type    TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  ref_count    INTEGER NOT NULL DEFAULT 0   -- Aufräumen nur nach Prüfung
) STRICT;

-- Zuordnung eigener Einträge zu Einträgen eines fremden Dienstes (ADR-0106, Migration 7): nur dieses Gerät, nicht synchronisiert
CREATE TABLE _forge_external_link (
  link_id      TEXT NOT NULL,               -- Verknüpfung (Workspace-Einstellung, z. B. ein Apple-Kalender)
  external_id  TEXT NOT NULL,
  record_id    TEXT NOT NULL,               -- eindeutig je Verknüpfung
  base         TEXT NOT NULL,               -- JSON: zuletzt abgeglichener Stand, Grundlage für das Zusammenführen
  synced_at    TEXT NOT NULL,
  PRIMARY KEY (link_id, external_id)
) STRICT;
```

## 3. Fachtabellen

Jede Nutzertabelle wird zu einer `STRICT`-Tabelle mit festen Systemspalten:

```sql
CREATE TABLE "t_tbl_8k2m4q7x1p" (
  id           TEXT PRIMARY KEY NOT NULL,   -- UUIDv7
  _created_at  TEXT NOT NULL,
  _updated_at  TEXT NOT NULL,
  _created_by  TEXT,
  _updated_by  TEXT,
  _deleted_at  TEXT,                        -- Löschmarkierung (Tombstone)
  _hlc         TEXT NOT NULL,               -- HLC der letzten Änderung
  _version     INTEGER NOT NULL DEFAULT 1,  -- optimistische Sperre
  _field_hlc   TEXT NOT NULL DEFAULT '{}',  -- JSON {fieldId: hlc}, für feldweises Zusammenführen ab 0.7

  "c_fld_3n9v0r2k1a" TEXT    NOT NULL,                                     -- Hersteller (text, Pflicht)
  "c_fld_7p1x5m8q2c" INTEGER,                                              -- Kaufpreis (currency EUR, Cent)
  "c_fld_0q4w6e8r1t" INTEGER CHECK ("c_fld_0q4w6e8r1t" >= 0),              -- Kilometerstand (integer, min 0)
  "c_fld_5t7y9u1i3o" TEXT,                                                 -- Kraftstoff (single_select, Options-ID)
  "c_fld_2a4s6d8f0g" TEXT REFERENCES "t_tbl_1z3x5c7v9b"(id) ON DELETE RESTRICT -- Halter (reference, n:1)
) STRICT;

CREATE INDEX "i_tbl_8k2m4q7x1p__alive" ON "t_tbl_8k2m4q7x1p"(_deleted_at);
```

**Regeln [EMPFEHLUNG]:**

- Datensätze werden **nicht physisch gelöscht**, sondern mit `_deleted_at` markiert (Papierkorb). Endgültiges Löschen ist eine eigene, bestätigte Aktion und bleibt als Tombstone-Zeile ohne Fachwerte erhalten, solange Synchronisation das erfordert.
- Pflichtfelder werden **ausschließlich in der Anwendungsschicht** geprüft; Fachspalten erhalten **nie** `NOT NULL` (umgesetzt in Phase 2, vereinfacht gegenüber dem ersten Entwurf). Grund: Jede Änderung von „Pflicht“ würde sonst eine Tabellen-Neuerstellung erfordern und an Altdaten scheitern. Das Feld `required` steuert Formulare und Commands; Altdaten ohne Wert werden als *Integritätswarnung* gemeldet, nicht verworfen.
- **Endgültiges Löschen** entfernt die Fachwerte aus der Zeile **und aus allen Journal-Einträgen dieses Datensatzes** (Löschpflicht, z. B. Mieterdaten). Die Zeile bleibt als Tombstone für die Synchronisation erhalten und kann nicht wiederhergestellt werden.
- Eindeutigkeit (`unique`) wird über **partielle Unique-Indizes** auf lebende Datensätze umgesetzt: `CREATE UNIQUE INDEX … WHERE _deleted_at IS NULL`.
- Fremdschlüssel: `PRAGMA foreign_keys = ON` bei jeder Verbindung. Löschmarkierte Datensätze bleiben referenzierbar; die Integritätsprüfung meldet Verweise auf Datensätze im Papierkorb.
- **Keine Trigger mit Fachlogik** in SQLite. Logik gehört in den Kern, damit sie testbar und mit anderen Speichern austauschbar bleibt.

## 4. Abbildung der Datentypen (Handover §5.1)

| FORGE-Typ | SQLite-Spalte | Kanonische Darstellung | MVP 0.1 | Hinweise |
|---|---|---|---|---|
| `text` | TEXT | Unicode NFC, ohne Steuerzeichen | ✓ | `maxLength`, `pattern` |
| `long_text` | TEXT | Markdown-Teilmenge | ✓ | gerendert ohne HTML |
| `integer` | INTEGER | 64-Bit | ✓ | in JS als `number`, sofern ±2⁵³; sonst Fehler |
| `decimal` | INTEGER | Wert × 10^`scale` | ✓ | `scale` 0–12, Pflichtoption |
| `currency` | INTEGER | kleinste Einheit (Cent) | ✓ | Währung fest pro Feld (ISO 4217); Mehrwährung später über Zusatzspalte |
| `percent` | INTEGER | Anteil × 10^`scale` (0,155 = 15,5 %) | ✓ | Speicherung als Anteil, Anzeige als Prozent |
| `date` | TEXT | `YYYY-MM-DD` | ✓ | ohne Zeitzone |
| `time` | TEXT | `HH:MM` oder `HH:MM:SS` | ✓ | |
| `datetime` | TEXT | `YYYY-MM-DDTHH:MM:SS.sssZ` (UTC) | ✓ | Anzeige in lokaler Zone; sortierbar als Text |
| `boolean` | INTEGER | 0/1, `CHECK IN (0,1)` | ✓ | |
| `single_select` | TEXT | Options-ID (`opt_…`) | ✓ | Labels änderbar ohne Datenänderung |
| `multi_select` | TEXT | JSON-Array von Options-IDs, sortiert | ✓ | Filter über `json_each` |
| `email` | TEXT | kleingeschriebene Domain | ✓ | einfache Prüfung, keine RFC-Vollprüfung |
| `phone` | TEXT | E.164 wenn möglich, sonst Rohtext | ✓ | |
| `url` | TEXT | absolute URL, `http(s)` | ✓ | nur `http`/`https` anklickbar |
| `address` | TEXT | JSON `{street, postalCode, city, region, country}` | – | 0.4 |
| `geo` | TEXT | JSON `{lat, lon}` (WGS84) | – | 0.4 (Karte) |
| `file`, `image` | TEXT | JSON-Array `[{blob, name, mime, size}]` | – | Blob-Store, ab 0.2 |
| `reference` | TEXT (FK) bzw. Verknüpfungstabelle | Datensatz-ID(s) | – (Speicherformat fest) | 0.3 |
| `formula` | keine (berechnet) bzw. Cache-Spalte | – | – | 0.5 |
| `rollup`/`lookup` | keine (berechnet) | – | – | 0.5 |
| `autonumber` | INTEGER | fortlaufend pro Tabelle | – | **Achtung Sync:** siehe Risiko R7 |
| `created_at`, `updated_at`, `record_id` | Systemspalten | – | ✓ | als Felder einblendbar, nicht schreibbar |

## 5. Beziehungen (Handover §5.2)

| Art | Speicherung | Integrität |
|---|---|---|
| n:1 (viele zu eins) | Spalte `c_<fieldId>` mit FK auf `t_<target>.id` | `ON DELETE RESTRICT` (Standard), `SET NULL` oder anwendungsseitiges Kaskadieren auf Tombstones |
| 1:1 | wie n:1 plus partieller Unique-Index | wie oben |
| n:m | Verknüpfungstabelle `l_<relationId>(left_id, right_id, position, _created_at, _deleted_at, _hlc)`; PK `(left_id, right_id)` | FKs auf beide Seiten |
| selbstreferenzierend | wie n:1/n:m mit gleicher Zieltabelle | Zyklusprüfung für Baumansichten im Kern |
| zwischen Apps | wie oben; möglich, weil alle Apps eines Workspace in einer Datei liegen | App-Export muss fremde Ziele auflösen oder als ID-Verweise exportieren |
| Rückwärtsbeziehung | **keine eigene Speicherung**, nur Definition (`inverseFieldId`) und Abfrage | – |

Kaskadierendes Löschen arbeitet über Löschmarkierungen im Kern, nicht über `ON DELETE CASCADE`, damit jede betroffene Zeile im Journal erscheint und wiederhergestellt werden kann.

## 6. Abfragen

UI und Automationen formulieren Abfragen als **JSON-AST** ([ADR-0019](../adr/0019-query-ast-statt-sql.md)):

```json
{
  "table": "tbl_8k2m4q7x1p",
  "select": ["fld_3n9v0r2k1a", "fld_7p1x5m8q2c"],
  "where": { "op": "and", "args": [
    { "op": "gte", "field": "fld_0q4w6e8r1t", "value": 100000 },
    { "op": "in",  "field": "fld_5t7y9u1i3o", "value": ["opt_diesel", "opt_benzin"] }
  ]},
  "orderBy": [{ "field": "fld_7p1x5m8q2c", "dir": "desc" }],
  "limit": 100,
  "includeDeleted": false
}
```

Der Query-Compiler in `data-engine` übersetzt das in **parametrisiertes SQL**. Bezeichner werden nur aus validierten IDs erzeugt (Muster `^[a-z]{3}_[0-9a-z]{10,26}$`) und zusätzlich in doppelte Anführungszeichen gesetzt. Werte werden immer als Parameter gebunden. So gibt es keinen Weg, eigenes SQL einzuschleusen.

### 6.1 Semantik (normativ, umgesetzt in Phase 2)

Der SQL-Compiler (`@forge/data-engine`) und die TypeScript-Auswertung (`evaluateFilter` in `@forge/definition`, für bedingte Sichtbarkeit und Automationen) verhalten sich **identisch**. Ein Property-Test vergleicht beide mit zufälligen Daten, Filtern und Sortierungen.

| Thema | Regel |
|---|---|
| Leere Werte | `eq`, `lt`…`gte`, `in`, `contains`, `starts_with`, `has_any`, `has_all` treffen nie auf leere Werte. **`neq` und `nin` schließen leere Werte ein** („ist nicht Diesel“ trifft auch Fahrzeuge ohne Kraftstoff). |
| `not` | Negiert genau; jeder Vergleich ist in SQL auf 0/1 abgebildet (`IFNULL`), sodass `NULL` nie durchschlägt. |
| Textsuche, `contains` | Groß-/Kleinschreibung nur für ASCII ignoriert (SQLite `LIKE`); Umlaute werden unterschieden. Bekannte Einschränkung bis FTS5 (Schuld D4). `%`, `_` und `\` werden als normale Zeichen gesucht. |
| Textvergleich, Sortierung | nach Unicode-Codepunkten (= SQLite `BINARY`), nicht nach UTF-16 wie JavaScripts `<` |
| Sortierung | leere Werte **immer zuletzt** (auf- und absteigend); Einfachauswahl nach Reihenfolge der Optionen; bei Gleichstand nach ID |
| Papierkorb | Standard nur lebende Datensätze; `scope: 'trash'` zeigt den Papierkorb ohne endgültig gelöschte |

## 7. SQLite-Integrationsstrategie

| Thema | Festlegung | Status |
|---|---|---|
| Bibliothek | `@sqlite.org/sqlite-wasm`, Version gepinnt, `.wasm` **in `forge.html` eingebettet** und aus Bytes instanziiert (kein CDN, kein Nachladen) | [EMPFEHLUNG], Einbettung [ANNAHME] Spike S6 |
| VFS | `opfs-sahpool` (benötigt keine COOP/COEP-Header) | [ANNAHME], Spike S1 |
| Ausführungsort | Dedicated Worker; Zugriff nur über RPC | [EMPFEHLUNG] |
| Pragmas | `foreign_keys=ON`, `journal_mode` je nach VFS (bei sahpool `DELETE`/`TRUNCATE`; WAL ist in OPFS nicht verfügbar **[ANNAHME]**), `synchronous=FULL` | [EMPFEHLUNG] |
| Transaktionen | jeder Command eine Transaktion (`BEGIN IMMEDIATE`); Migrationen eine Transaktion | [EMPFEHLUNG] |
| Persistenzschutz | `navigator.storage.persist()` beim Start anfordern und Status in den Einstellungen anzeigen | [EMPFEHLUNG] |
| Integrität | `PRAGMA integrity_check` und `foreign_key_check` beim Backup und auf Anforderung; eigene Prüfung Definition ↔ Schema | [EMPFEHLUNG] |
| Node.js (Tests, CLI, Server) | **dasselbe SQLite-WASM** über `@forge/adapter-sqlite-wasm` (Datenbank im Arbeitsspeicher); Tests laufen exakt gegen die Engine des Browsers. Für Dateien auf einem Server/CLI später `node:sqlite` oder Rohdatei-Export [OFFEN] | umgesetzt (Phase 2) |
| Native Hülle (später) | Capacitor-SQLite-Plugin oder eigenes Swift-Plugin hinter `StoragePort` | [OFFEN] |
| Mindestversion | SQLite ≥ 3.45 (STRICT, `DROP COLUMN`, JSON-Funktionen, `VACUUM INTO`) | [EMPFEHLUNG] |
| Fallback ohne OPFS | `wa-sqlite` + IndexedDB-VFS; letzte Rückfallebene In-Memory mit Warnung und Pflicht-Export | [EMPFEHLUNG] |

## 8. Antworten auf die offenen Fragen aus Handover §16

| Frage | Antwort | Status |
|---|---|---|
| 1 Datenmodell | Hybrid (C) | [EMPFEHLUNG] |
| 2 SQLite primär oder Archiv | primär operativ; zusätzlich JSON als offenes Exportformat | [EMPFEHLUNG] |
| 3 Eine DB oder pro App | eine pro Workspace | [EMPFEHLUNG] |
| 4 Beziehungen über Apps | normale FKs innerhalb des Workspace | [EMPFEHLUNG] |
| 5 Dynamische Migrationen | Diff → Plan → Bestätigung → Transaktion, siehe [08](08-migrationen.md) | [EMPFEHLUNG] |
| 12 Dokumente und große Dateien | inhaltsadressierter Blob-Store außerhalb von SQLite ([ADR-0016](../adr/0016-blob-store.md)) | [EMPFEHLUNG] |
