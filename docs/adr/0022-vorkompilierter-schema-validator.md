# ADR-0022: JSON-Schema-Validator wird beim Build vorkompiliert

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Ergänzt:** [ADR-0008](0008-app-definitionen-als-versioniertes-json.md) (JSON-Schema mit `ajv`), [ADR-0021](0021-single-file-build.md) (CSP)
- **Umkehrkosten:** gering

## Kontext

ADR-0008 sieht die Strukturprüfung der App-Definitionen mit `ajv` vor. `ajv` erzeugt seine Prüffunktionen zur Laufzeit per `new Function`. Das ist durch die CSP der Einzeldatei (kein `'unsafe-eval'`, ADR-0021) und durch Projektregel 4 ausgeschlossen. Ein Validator, der im Browser nicht läuft, würde Import, Studio und KI-Entwürfe ungeprüft lassen.

## Entscheidung

- Der Validator wird **beim Entwickeln** mit `ajv` im *standalone*-Modus aus dem normativen Schema erzeugt (`pnpm gen`) und als gewöhnliches ES-Modul eingecheckt: `packages/definition/src/generated/validate-app-definition-v1.js`.
- `ajv` ist nur Entwicklungsabhängigkeit; zur Laufzeit gibt es kein `ajv`, kein `eval`, kein `new Function`.
- `ajv` erzeugt auch im ESM-Modus ein `require()` für `ucs2length`. Der Generator ersetzt es durch eine gleichwertige Inline-Funktion (Länge in Unicode-Codepunkten). Jedes andere `require`, `eval` oder `new Function` im Ergebnis bricht die Generierung ab.
- CI prüft mit `pnpm gen:check`, dass die eingecheckte Datei exakt dem Schema entspricht.
- Belegt durch den E2E-Test: Die Strukturprüfung erkennt in `forge.html` unter strikter CSP fehlerhafte Definitionen.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| `ajv` zur Laufzeit mit `'unsafe-eval'` | schwächt die wichtigste Sicherheitsgrenze (CSP) für die ganze Anwendung |
| Handgeschriebene Strukturprüfung | doppelte Wahrheit neben dem normativen Schema, Drift unvermeidlich |
| Anderer Validator ohne Codegenerierung (interpretierend) | zusätzliche Abhängigkeit; ajv ist verbreitet und strikt bei Schemafehlern |

## Konsequenzen

- Generierte Datei ca. 165 KB (unminifiziert); in `forge.html` minifiziert enthalten (Gesamtdatei 160 KB).
- Ab Formatversion 2 gibt es je Version einen eigenen generierten Validator; alte Validatoren werden nicht gelöscht.
