# ADR-0014: Eigene Formelsprache mit Parser, AST und Interpreter

- **Status:** Akzeptiert (Umsetzung 0.5, Speicherformat ab 0.1)
- **Kategorie:** [EMPFEHLUNG] (kein eval: [FEST], Handover §5.6)
- **Datum:** 2026-11-28
- **Umkehrkosten:** hoch (Semantik), gering (Implementierung)

## Entscheidung

- Syntax angelehnt an Tabellenkalkulationen/Airtable: `IF({Kilometerstand} > 0, {Kaufpreis} / {Kilometerstand}, BLANK())`.
- Eigener Lexer und Pratt-Parser → AST mit **Feld-IDs** statt Namen → statische Typprüfung → Interpreter in reinem TypeScript.
- Gespeichert werden Quelltext und AST; maßgeblich ist der AST. Umbenennungen von Feldern brechen keine Formeln.
- Funktionen als Whitelist, rein und deterministisch (`TODAY()` erhält die Zeit über ClockPort).
- Abhängigkeitsgraph zwischen berechneten Feldern; Zyklen sind ein Validierungsfehler.
- `languageVersion` für spätere Änderungen der Semantik.
- Ausführung zunächst in JS beim Lesen; später optional Übersetzung einfacher Formeln in SQL-Ausdrücke für Filter und Sortierung.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| `eval`/`new Function` | Sicherheitsrisiko, ausgeschlossen |
| HyperFormula | GPL-3.0 bzw. kommerzielle Lizenz; auf Zellbezüge ausgelegt, nicht auf Datensätze |
| Python im Browser (wie Grist) | Pyodide sehr groß, langsamer Start auf iPhone |
| Formeln direkt als SQL | Sicherheits- und Portabilitätsprobleme, an SQLite gebunden |
