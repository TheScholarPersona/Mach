# ADR-0010: Änderungsjournal, Tombstones und HLC ab Version 0.1

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Umkehrkosten:** hoch (Nachrüsten ist teurer als Einbauen)

## Kontext

Handover §15: „Synchronisationsanforderungen müssen bereits bei früheren Datenmodellentscheidungen berücksichtigt werden." Außerdem gefordert: nachvollziehbare Änderungen und Löschungen (§7), Automationen (§5.7).

## Entscheidung

Ab 0.1:
- Jede Änderung schreibt in derselben Transaktion einen Eintrag in `_forge_journal` (`op_id`, `hlc`, `device_id`, `tx_id`, `kind`, Payload mit neuen und alten Werten).
- Datensätze werden per `_deleted_at` markiert statt gelöscht.
- Jede Zeile trägt `_hlc` und `_field_hlc`; jede Installation hat eine Geräte-ID.
- Commands tragen eine `clientOpId` (Idempotenz).

## Konsequenzen

- Etwa 1,5–2× Schreibvolumen; Journal muss später kompaktierbar sein (Snapshots + Kürzung bestätigter Einträge).
- Liefert Undo, Audit-Trail und Automation-Trigger ohne Zusatzaufwand.
