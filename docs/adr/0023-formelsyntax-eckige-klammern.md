# ADR-0023: Formelsyntax – `[Feld]` als Schreibweise, `{Feld}` weiterhin lesbar

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0014](0014-formel-engine.md) (Formel-Engine; dort Beispielsyntax `{Feld}`)
- **Umkehrkosten:** gering (gespeichert wird der AST mit Feld-IDs, nicht der Text)

## Kontext

ADR-0014 zeigt Formeln in Airtable-Schreibweise: `IF({Kilometerstand} > 0, {Kaufpreis} / {Kilometerstand}, BLANK())`.
Die Referenz FORGE Studio 3.0, auf deren Funktionsumfang das Projekt hinarbeitet (`docs/paritaet-studio-3.0.md`), nutzt `[Feld]` und `[Verknüpfung].[Feld]`.
Anwender, die aus Studio 3.0 kommen, kennen diese Schreibweise; außerdem braucht der Zugriff über Verknüpfungen eine zweiteilige Form.

## Entscheidung

1. [EMPFEHLUNG] Die Schreibweise im Editor und beim Drucken ist `[Feld]` bzw. `[Verknüpfung].[Feld]`; Argumente werden mit `;` (oder `,`) getrennt.
2. [FEST] `{Feld}` wird weiterhin gelesen (Beispieldefinition, ältere Entwürfe). Beide Formen ergeben denselben AST.
3. [FEST] Unverändert aus ADR-0014: Gespeichert und ausgewertet wird ausschließlich der AST mit Feld-IDs (`options.expression.ast`). `source` ist nur Anzeige und wird beim Speichern im Studio aus dem AST neu erzeugt. Umbenennen von Feldern ändert keine Formel.
4. [EMPFEHLUNG] Deutsche Funktionsnamen (WENN, SUMME, MITTELWERT, ANZAHL, RUNDEN, UND, ODER, NICHT, HEUTE …) werden als Aliasse gelesen und als englische Namen gespeichert.

## Folgen

- Kein Migrationsbedarf: Bestehende Definitionen bleiben gültig, ihr AST ändert sich nicht.
- Der Parser kennt zwei Klammerformen für Feldnamen. Feldnamen dürfen deshalb weder `]` noch `}` enthalten, wenn sie in Formeln verwendet werden sollen. [OFFEN] Escape-Form für solche Namen, falls nötig.
