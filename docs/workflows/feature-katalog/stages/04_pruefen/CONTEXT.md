# Stage 04 – Prüfen

## Inputs
- Layer 4: `catalog/`, der Code und die Berichte unter `reports/` aus Stage 03.
- Layer 3: `tools/feature-catalog/schema.mjs` und `analyze.mjs` (die Prüfregeln als Code).

## Ablauf
- `pnpm catalog:check` gleicht Katalog, Code und Testberichte ab; `--hints` zeigt auch Hinweise.
- Jede Meldung führt in die Stage, die sie verursacht hat:

| Meldung | zurück zu |
|---|---|
| `SCHEMA`, `DUPLICATE_ID`, `UNKNOWN_AREA`, `UNKNOWN_GROUP` | 02 Beschreiben |
| `UNOWNED`, `UNASSIGNED`, `UNKNOWN_API/COMMAND/EVENT/ROUTE/COMPONENT` | 02 Beschreiben |
| `ACCEPTANCE_MISSING`, `RULE_WITHOUT_ACCEPTANCE`, `COMPARISON_MISSING` (Einstufung ggü. Studio 3.0 fehlt) | 02 Beschreiben |
| `UNKNOWN_DEPENDENCY` (`dependsOn` auf ein Feature, das es nicht gibt) | 02 Beschreiben |
| `EVIDENCE_MISSING`, `EVIDENCE_UNLINKED`, `ACCEPTANCE_UNCOVERED`, `UNKNOWN_TEST` | 03 Belegen |
| `EVIDENCE_NO_ASSERTION`, `RULE_CODE_NOT_ASSERTED`, `EVIDENCE_STATUS_ONLY`, `EVIDENCE_UNRELATED` | 03 Belegen (Test verbessern oder anderen wählen) |
| `EVIDENCE_FAILED`, `EVIDENCE_SKIPPED`, `EVIDENCE_NOT_RUN` | Funktionsschritt 02 (Code oder Test reparieren), dann 03 |

## Outputs
- Fehlerliste. Ziel: 0 Fehler, 0 Warnungen. Alle Features sind nachgewiesen.

## Verify
- Keine Meldung durch Abschwächen eines Tests oder Löschen eines Kriteriums „behoben“.

## Review Gate
- Ohne 0 Fehler kein Weiter zu Stage 05.
