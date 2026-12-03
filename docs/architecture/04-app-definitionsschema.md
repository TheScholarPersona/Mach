# 04 – Metadaten- und App-Definitionsschema

Normativ: [`schema/forge-app-definition.v1.schema.json`](../../schema/forge-app-definition.v1.schema.json) (JSON Schema 2020-12). Beispiel: [`schema/examples/fahrzeugverwaltung.forge.json`](../../schema/examples/fahrzeugverwaltung.forge.json). Grundlage: [ADR-0008](../adr/0008-app-definitionen-als-versioniertes-json.md).

## 1. Ziele

- **Selbstbeschreibend und langlebig:** Eine Definition muss in 20 Jahren ohne FORGE-Code verständlich sein. Deshalb JSON, eine öffentliche Schemadatei und sprechende Schlüssel.
- **Versioniert auf zwei Ebenen:**
  - `formatVersion`: Version des *Formats* (dieses Dokuments). Änderungen am Format erfordern einen **Upgrader** (`v1 → v2`), eine reine Funktion im Paket `definition`.
  - `app.revision`: Revision *einer konkreten App*. Jede Veröffentlichung erzeugt eine neue, unveränderliche Revision.
- **Kein ausführbarer Code.** Formeln, Bedingungen und Filter sind Ausdrücke einer eigenen, sicheren Sprache bzw. JSON-ASTs. Es gibt kein Feld, das JavaScript, SQL oder HTML enthält **[EMPFEHLUNG]**. Das ist zugleich die wichtigste Sicherheitsgrenze für KI-generierte Apps.
- **Erweiterbar:** Unbekannte Schlüssel unter `x-…` werden von der Runtime ignoriert und unverändert erhalten. Alle anderen unbekannten Schlüssel sind ein Validierungsfehler.

## 2. Identifikatoren

| Eigenschaft | `id` | `key` | `label` / `name` |
|---|---|---|---|
| Zweck | technische Identität | lesbarer Bezeichner für Formeln, Export, API | Anzeige |
| Format | `<präfix>_<10–26 Zeichen [0-9a-z]>` | `^[a-z][a-z0-9_]{0,47}$` | beliebiger Text |
| Erzeugung | zufällig (≥ 50 Bit), nie aus Labels | aus dem Label abgeleitet (Transliteration), eindeutig im Geltungsbereich | Nutzer |
| Änderbar | **nie** | ja (Formeln speichern IDs, nicht Keys) | ja |
| Wiederverwendung nach Löschen | **nie** | ja | ja |
| Physischer Name in SQLite | `t_<id>`, `c_<id>` | nur in lesbaren Views | – |

Präfixe: `wsp` Workspace, `app` App, `tbl` Tabelle, `fld` Feld, `opt` Auswahloption, `rel` Beziehung, `idx` Index, `viw` Ansicht, `frm` Formular, `pag` Seite, `dsh` Dashboard, `wdg` Widget, `flt` Dashboard-Filter, `aut` Automation, `sec` Abschnitt, `rpt` Bericht.

Wird eine Vorlage zweimal installiert oder eine App importiert, die mit vorhandenen IDs kollidiert, werden **alle IDs konsistent neu vergeben** (ID-Remapping beim Import). Dafür kennt der Kern alle Stellen, an denen IDs referenziert werden. Dies ist ein Grund, warum Formeln als AST mit ID-Knoten gespeichert werden.

## 3. Struktur

```
AppDefinition
├─ $schema, format = "forge.app", formatVersion = 1
├─ app            { id, key, name, description?, icon?, color?, revision, minRuntime? }
├─ tables[]       { id, key, name, description?, primaryFieldId, archived?, fields[], indexes[] }
│   └─ fields[]   { id, key, label, type, required?, unique?, default?, description?,
│                   validation?, options?, archived?, createdInRevision }
├─ relations[]    { id, kind, from {tableId, fieldId}, to {tableId, inverseFieldId?}, onDelete }
├─ views[]        { id, tableId, name, type, config }
├─ forms[]        { id, tableId, name, layout { sections[] { id, title?, columns, items[] } } }
├─ navigation     { items[] { id, label, icon?, target {type: view|form|dashboard|page, id} } }
├─ dashboards[]   { id, name, description?, widgets[] { id, type: kpi|bar|line|donut|table, title, width? 1–4,
│                   source { tableId, filter? }, measure { fn: count|sum|avg|min|max, fieldId? },
│                   groupBy? { fieldId, bucket?: day|week|month|quarter|year }, sort?, limit? },
│                   filters?[] { id, kind: period|choice, label, tableId, fieldId, defaultPeriod? } }   (Stufe D, ADR-0024)
├─ automations[]  { id, name, enabled?, tableId, trigger, condition?, actions[] } (ADR-0051)
└─ x-*            Erweiterungen
```

### 3.1 Feldoptionen nach Typ

| Typ | `options` |
|---|---|
| `text` | `maxLength?`, `multiline: false` |
| `long_text` | `format: "plain" \| "markdown"` |
| `integer` | – (Grenzen in `validation.min/max`) |
| `decimal` | `scale` (Pflicht, 0–12) |
| `currency` | `currency` (ISO 4217, Pflicht), `scale` (Standard aus Währung, EUR = 2) |
| `percent` | `scale` (Pflicht; Nachkommastellen des Anteils) |
| `date`, `time`, `datetime` | `datetime`: `display: "local" \| "utc"` |
| `single_select`, `multi_select` | `choices[] { id, label, color?, archived? }` |
| `reference` | `relationId` (Pflicht) |
| `formula` | `expression { source, ast }`, `resultType` |
| `file`, `image` | `maxFiles?`, `accept?` |

### 3.2 Werte in Definitionen [EMPFEHLUNG, umgesetzt in Phase 1]

| Stelle | Darstellung |
|---|---|
| `default`, Filterwerte (`value`) | **kanonische JSON-Form** des Feldtyps (wie im Export): Dezimal, Währung und Prozent als Text mit fester Skala (`"1234.50"`, Prozent als Anteil `"0.1550"`), Auswahl als Options-ID, Mehrfachauswahl als Array von IDs, Datum `JJJJ-MM-TT`, Zeitpunkt UTC ISO 8601 |
| `validation.min` / `max` | **Anzeigeeinheiten**: Währung in Euro (nicht Cent), Prozent in Prozentpunkten (`max: 100`) |

### 3.3 Ausdrücke

Bedingungen (bedingte Sichtbarkeit, Filter, Automationsbedingungen) verwenden dasselbe **Filter-AST** wie Abfragen (siehe [03](03-datenmodell-und-sqlite.md) §6). Formeln speichern **beides**: den Quelltext für die Anzeige und den AST mit Feld-IDs für die Ausführung. Bei Abweichungen gilt der AST; der Quelltext wird aus dem AST neu erzeugt (siehe [ADR-0014](../adr/0014-formel-engine.md)).

## 4. Kanonische Form und Hash

Eine Revision wird **kanonisch** gespeichert: Schlüssel sortiert, keine Leerzeichen, Arrays in der fachlichen Reihenfolge (Reihenfolge ist Bedeutung, z. B. Feldreihenfolge). Über die kanonische Form wird ein SHA-256 gebildet. Damit sind Revisionen vergleichbar, Duplikate erkennbar und Synchronisation idempotent.

## 5. Validierung in drei Stufen

| Stufe | Prüft | Werkzeug |
|---|---|---|
| 1 Struktur | Pflichtfelder, Typen, Muster, unbekannte Schlüssel | JSON Schema (`ajv`) |
| 2 Semantik | Eindeutigkeit von IDs und Keys, alle Verweise auflösbar (`tableId`, `fieldId`, `relationId`, `choiceId`), `primaryFieldId` existiert, keine zirkulären Formeln, Typverträglichkeit von Formeln und Filtern, Formularfelder gehören zur Tabelle | `definition/validate.ts` |
| 3 Übergang | Diff zur aktiven Revision: unveränderte IDs bei gleichem Objekt, verbotene Änderungen (z. B. Typänderung eines Systemfelds), Einstufung destruktiver Schritte | Migrationsplaner |

Eine Definition wird **nur veröffentlicht, wenn alle drei Stufen fehlerfrei sind**. Warnungen (z. B. „Pflichtfeld hat 12 leere Altdatensätze") werden angezeigt, blockieren aber nicht. Das gilt für alle Quellen gleich: Studio, Import, Vorlage, KI **[FEST]** (Handover §5.10).

## 6. Kompatibilitätsregeln

- Die Runtime liest **alle früheren `formatVersion`s** über die Kette der Upgrader. Upgrader dürfen nie entfernt werden.
- Eine Runtime, die eine **neuere** `formatVersion` erhält, öffnet die App nur lesend und meldet „Runtime zu alt". Sie darf die Definition nicht zurückschreiben.
- Innerhalb einer `formatVersion` sind nur **additive** Änderungen erlaubt (neue optionale Schlüssel, neue Feldtypen mit Standardverhalten „nicht unterstützt").
- `app.minRuntime` erlaubt einer App, eine Mindestversion der Runtime zu fordern.
