# ADR-0009: Schemamigrationen über Diff, Plan und Bestätigung

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Schutz vor Datenverlust: [FEST], Handover §5.1, §7)
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel

## Entscheidung

- Studio bearbeitet Entwürfe; nur „Publish" ändert das Schema.
- Publish = Diff → Migrationsplan (Einstufung sicher/verlustbehaftet/destruktiv) → Analyse auf echten Daten → Bestätigung bei verlustbehafteten oder destruktiven Schritten → Snapshot → eine Transaktion.
- Löschen nur zweistufig: erst archivieren, später endgültig löschen.
- Verlustbehaftete Typänderungen bewahren Originalwerte in Schattenspalten.

Details: [08](../architecture/08-migrationen.md).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Sofortiges DDL bei jeder Änderung im Studio | keine Vorschau, keine Bündelung, hohes Risiko |
| Nie DDL, alles additiv (Spalten nie löschen) | Datei wächst unbegrenzt; Datenschutzlöschungen unmöglich |
