# Stage 05 – Veröffentlichen

## Inputs
- Geprüfter Katalog aus Stage 04 und die Berichte unter `reports/`.
- Layer 3: `tools/feature-catalog/view.mjs` (Ansicht: einzelne Datei, strikte CSP, nur DOM-APIs).

## Ablauf
- `pnpm catalog:build` (letzter Schritt von `pnpm run verify`) schreibt `catalog/dist/catalog.json` und
  `catalog/dist/feature-katalog.html`.
- Auslieferung mit der App:
  - `catalog/dist/feature-katalog.html` nach `release/` kopieren;
  - `release/SHA256SUMS` neu schreiben ([Funktionsschritt, Stage 05](../../../funktionsschritt/stages/05_abschliessen/CONTEXT.md));
  - `node tools/check-docs.mjs` bestätigt die Prüfsummen.
- Die CI legt die Ansicht zusätzlich als Artefakt „feature-katalog“ ab.

## Outputs
- `catalog/dist/feature-katalog.html` und `catalog.json`, aktualisiertes `release/`.

## Verify
- Die Kopfzeile der Ansicht nennt „Mit Testergebnissen“ und 0 Fehler.
- Die Zahl der Features und Nachweise steht im Bericht an den Anwender.

## Review Gate
- In `release/` nur mit grünem `pnpm run verify`; Commit und Push nach dem Funktionsschritt.
