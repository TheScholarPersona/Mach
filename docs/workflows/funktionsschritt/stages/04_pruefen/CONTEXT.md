# Stage 04 – Prüfen

## Inputs
- Arbeitsstand aus Stage 02 und 03.
- [Feedback-Protokoll](../../../../feedback/protokoll.md) bei Fehlern.

## Ablauf
- `pnpm run verify` ausführen: Validator aktuell, Lint (ESLint, Paketgrenzen, Übersetzung, Dokumentation mit `tools/check-docs.mjs`), Typen, Tests, Build, Einzeldatei, E2E,
  Katalog.
- Bei Fehlern den betroffenen Teil einzeln wiederholen (`pnpm lint`, `pnpm typecheck`, `pnpm vitest run <datei>`, `pnpm e2e`),
  Ursache beheben, dann den vollen Lauf wiederholen.
- Der Browsertest lässt sich aufteilen: `E2E_PART=light`, `dark` und `rest` mit `node tests/e2e/forge-web.e2e.mjs` nebeneinander starten.
  Zusammen prüfen sie dasselbe wie ein ganzer Lauf; dazu immer `node tests/e2e/server.e2e.mjs`, `node tests/e2e/mitteilungen.e2e.mjs` und `node tests/e2e/skyline.e2e.mjs`.
- Ein Formatierer kann Dateien nach dem Schreiben umformatieren: vor gezielten Änderungen die Datei neu lesen.

## Outputs
- Vollständig grüner `verify`-Lauf; Zahl der Features und Nachweise aus der Katalogausgabe für den Bericht.

## Verify
- Kein Test übersprungen, abgeschwächt oder auskommentiert, um grün zu werden.
- Ein unerwarteter Fehler mit neuer Ursache ist als Eintrag im Feedback-Protokoll erfasst.

## Review Gate
- Ohne grünen Lauf kein Commit (Regel 12).
