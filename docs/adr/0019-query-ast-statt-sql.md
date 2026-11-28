# ADR-0019: Abfragen als JSON-AST statt SQL in UI und Definitionen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel

## Entscheidung

UI, Ansichten, Formulare (bedingte Sichtbarkeit) und Automationen beschreiben Abfragen und Bedingungen als JSON-AST (Feld-IDs, Operatoren, Werte). Nur `data-engine` übersetzt in parametrisiertes SQL. Dasselbe AST wird für Prüfungen im Speicher (z. B. bedingte Sichtbarkeit im Formular) direkt in TypeScript ausgewertet.

## Begründung

Sicherheit (keine SQL-Injection), Austauschbarkeit des Speichers, Übertragbarkeit zu einem Server, Prüfbarkeit von KI-Ausgaben, eine Semantik für SQL und Speicher (Property-Test vergleicht beide).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| SQL-Fragmente in Definitionen | unsicher, an SQLite gebunden, nicht ID-stabil |
| Eigene textuelle Abfragesprache | zusätzlicher Parser ohne Nutzen gegenüber AST + visuellem Filtereditor |
