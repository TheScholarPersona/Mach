# ADR-0008: App-Definitionen als versioniertes JSON mit JSON-Schema

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (versioniertes JSON: [FEST], Handover §9)
- **Datum:** 2026-11-28
- **Umkehrkosten:** hoch

## Entscheidung

- Format `forge.app`, Feld `formatVersion` (Formatversion) und `app.revision` (App-Revision).
- Normatives Schema: `schema/forge-app-definition.v1.schema.json` (JSON Schema 2020-12). Validierung mit `ajv`; TS-Typen werden daraus abgeleitet oder gegen das Schema getestet.
- Revisionen sind unveränderlich, kanonisch serialisiert und per SHA-256 identifiziert.
- Formatänderungen nur über Upgrader `vN → vN+1`; Upgrader werden nie entfernt.
- Erweiterungen unter `x-*` werden erhalten.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Schema nur in TypeScript (Zod o. ä.) | an eine Sprache gebunden; Swift oder Python könnten es nicht prüfen |
| YAML | mehrdeutiger, kein Mehrwert für maschinell erzeugte Dateien |
| Definition in relationalen Metatabellen zerlegt | schwer zu versionieren und zu vergleichen; JSON-Revisionen sind einfacher und sync-freundlich |

## Konsequenzen

Studio, Import, Vorlagen und KI erzeugen alle dasselbe Format und durchlaufen dieselbe Validierung.
