# Workflow „Funktionsschritt“

Ein Funktionsschritt bringt eine Änderung von der Anfrage bis zur ausgelieferten `cuong-os.html` (ADR-0074). Jede Stage hat einen
eigenen Vertrag (`stages/NN_*/CONTEXT.md`) mit Inputs, Ablauf, Outputs, Prüfung und Freigabepunkt. Nur den Vertrag der aktuellen Stage
und die dort genannten Inputs laden.

| Stage | Aufgabe | Output | Freigabe |
|---|---|---|---|
| [01 Klären](stages/01_klaeren/CONTEXT.md) | Umfang, Regeln, Optionen | Plan, ADR-Nummer | bei größeren Funktionen: Anwender sagt „Ja“ |
| [02 Umsetzen](stages/02_umsetzen/CONTEXT.md) | Code und Tests | Änderungen, Vitest, E2E-Block | – |
| [03 Dokumentieren](stages/03_dokumentieren/CONTEXT.md) | ADR, Katalog, Hilfe, Übersetzung, Release-Text | Dokumente | – |
| [04 Prüfen](stages/04_pruefen/CONTEXT.md) | `pnpm run verify` | grüner Lauf | Commit erst danach |
| [05 Abschließen](stages/05_abschliessen/CONTEXT.md) | Commit, Push, Release-Dateien, CI, Bericht | Commit, `release/`, Bericht | – |

Dokumentieren steht vor dem Prüfen, weil `verify` auch Übersetzung und Katalog prüft.

## Rücksprünge

- Scheitert Stage 04, zurück zu 02 oder 03, nicht im Commit „reparieren“.
- Ändert der Anwender in 01 freigegebene Entscheidungen, gelten die Outputs von 02 und 03 als veraltet.
- Ist die CI nach dem Push rot (Stage 05), beginnt ein neuer Funktionsschritt „Fehlerbehebung“ ab 01. Ursache ins
  [Feedback-Protokoll](../../feedback/protokoll.md).

## Kleine Schritte

Reine Fehlerbehebungen ohne neue Entscheidung brauchen keine ADR. Reine Antworten auf Fragen durchlaufen diesen Workflow nicht.
