# ADR-0024: Dashboards als deklarative Widgets, ausgewertet in der Data Engine

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0008](0008-app-definitionen-als-versioniertes-json.md) (Definition als JSON), [ADR-0019](0019-query-ast-statt-sql.md) (Abfragen als AST), [ADR-0021](0021-single-file-build.md) (Einzeldatei)
- **Umkehrkosten:** gering (nur Definition und Auswertung, keine Datenmigration)

## Kontext

Studio 3.0 hat Dashboards mit Kennzahlen und Diagrammen (Paritätsliste Zeile 10). Im Schema waren `dashboards` bisher nur reserviert. Gebraucht wird ein Modell, das
in der Definition versioniert wird, ohne SQL in der Oberfläche auskommt, exakt mit Geldbeträgen rechnet und in der Einzeldatei ohne externe Bibliothek darstellbar ist.

## Entscheidung

1. [FEST] Ein Dashboard ist Teil der App-Definition: `dashboards[] { id, name, description?, widgets[] }` (normativ in `schema/`).
2. [EMPFEHLUNG] Ein Widget beschreibt **eine** Aggregation: Quelle (`tableId` + optionaler Filter-AST wie bei Ansichten), Kennzahl (`count|sum|avg|min|max` über ein Feld) und optional eine Gruppierung (Feld, bei Datumsfeldern mit Zeitraster `day|week|month|quarter|year`). Darstellung: `kpi` (ohne Gruppierung), `bar`, `line` (nur Datumsachse), `donut`, `table`.
3. [FEST] Die Auswertung erfolgt in `@forge/data-engine` als parametrisiertes SQL aus diesem AST (Regel 3). Die UI bekommt nur fertige Zahlen.
4. [FEST] Summen und Durchschnitte über Geld/Dezimalzahlen werden exakt berechnet (skalierte Ganzzahlen, Division mit definierter Rundung), nie über Gleitkomma (Regel 6).
5. [EMPFEHLUNG] Kennzahlen nur über gespeicherte Zahlenfelder. Formelfelder als Kennzahl oder Gruppierung sind [OFFEN] (würden Auswertung im Speicher statt in SQL erfordern).
6. [EMPFEHLUNG] Diagramme werden als eigenes SVG gezeichnet – keine Diagrammbibliothek (Größe, CSP, Einzeldatei).
7. [FEST] Felder und Tabellen, die ein Dashboard verwendet, können im Studio nicht gelöscht werden (wie bei Formeln).

## Folgen

- Dashboards sind mit der App versioniert, exportierbar und durch den Migrationsplaner „sicher“ (keine Datenänderung).
- Dashboard-weite Filter (Zeitraum, Auswahl) sind ein späterer, rein additiver Schemaschritt (Stufe D5).
- Grenzen: höchstens 200 Dashboards je App, 48 Widgets je Dashboard, 100 Gruppen je Widget.
