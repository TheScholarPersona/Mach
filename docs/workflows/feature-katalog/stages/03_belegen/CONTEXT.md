# Stage 03 – Belegen

## Inputs
- Layer 4: Akzeptanzkriterien aus Stage 02; die Testdateien der Funktion:
  - Vitest unter `packages/*/test/` bzw. `tools/**/test/`;
  - E2E-Prüfungen in `tests/e2e/forge-web.e2e.mjs`.
- Layer 3: Regeln 2–4 in [docs/feature-katalog.md](../../../../feature-katalog.md) (Nachweisarten, Zusicherung, Bezug).

## Ablauf
- **Testcode lesen** für jedes Kriterium: Welche Aktion löst die Fähigkeit aus? Welche Zusicherung prüft den Effekt bzw. den Fehlercode?
- **Nachweis eintragen:**
  - `kind`: `unit`, `integration`, `property` oder `e2e`;
  - `file`;
  - `test`: der Vitest-Testname exakt, bei E2E die Meldung ohne „[light]/[dark]“;
  - `covers`: die Kriterien, die der Test prüft.
- **Kein passender Test:** Test schreiben (zurück in den Funktionsschritt, Stage 02) oder das Feature mit Grund in den Prüfbestand
  (Datei `review.yaml` unter `catalog/`, wird bei Bedarf angelegt) – nie einen Scheinnachweis.
- **Tests ausführen:** `pnpm test` schreibt `reports/vitest-junit.xml`, `pnpm e2e` schreibt `reports/e2e-junit.xml`.

## Outputs
- Nachweise im Feature und aktuelle Testberichte unter `reports/`.

## Verify
- Kein Nachweis nur auf „lädt“ oder einen Status; übersprungene Tests zählen nicht.

## Review Gate
- Keines; weiter zu Stage 04.
