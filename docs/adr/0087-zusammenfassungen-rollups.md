# ADR-0087: Zusammenfassungen (Rollups)

- **Status:** Akzeptiert
- **Kategorie:** [FEST] (Speicherung und Berechnung), [EMPFEHLUNG] (Bedienung im Studio)
- **Datum:** 2026-12-14
- **Umkehrkosten:** mittel (Schemaregel für `rollup`-Optionen; Definitionen mit Rollups bräuchten beim Zurücknehmen einen Upgrader)
- **Baut auf:** ADR-0014 (Formeln beim Lesen), ADR-0019 (Abfragen als AST), ADR-0057 (n:m-Verknüpfungen),
  Dokument 13 (Roadmap Datenbank, DB1/DB2), Roadmap 2027, Arbeitspaket 7 („Verknüpfte Felder und Rollups ausbauen“).

## Kontext

Der Feldtyp `rollup` stand seit Version 0.1 im Schema, war aber als „noch nicht unterstützt“ markiert. Zusammenfassungen
über Verknüpfungen gingen nur per Formel (`SUMME([Fahrzeuge].[Kaufpreis])`). Formeln werden im Speicher berechnet; nach
ihnen lässt sich weder filtern noch sortieren, und sie gehen nicht über n:m-Verknüpfungen.

Häufige Fragen wie „Kunden mit mehr als drei offenen Aufgaben“ oder „Projekte nach letzter Aktivität sortieren“ brauchen
beides: Zusammenfassung und Abfrage.

## Entscheidung

1. [FEST] **Feldtyp `rollup` mit Optionen** `{relationId, aggregate, fieldId?, resultType, scale?, currency?}` (Schemaregel).
   - Zusammenfassungen: `count`, `count_values`, `sum`, `min`, `max`, `count_true`, `all_true`, `any_true`.
   - Ergebnistyp, Nachkommastellen und Währung folgen dem zusammengefassten Feld (`rollupResultOptions`). Damit bleibt jede
     Summe eine exakte Ganzzahl in Skaleneinheiten (Regel 6, kein Gleitkomma).
   - [OFFEN] Durchschnitt fehlt bewusst, bis eine Rundungsregel für exakte Teilung feststeht.
2. [FEST] **Erlaubte Wege** (`rollupPaths` in `packages/definition/src/rollups.ts`), nur innerhalb derselben App:
   - n:1 oder 1:1 rückwärts: Einträge der anderen Tabelle, deren Verknüpfung auf diesen Eintrag zeigt;
   - n:m von der Ausgangsseite (`left_id`) und von der Zielseite (`right_id`).
   - Zusammengefasst werden nur gespeicherte Spalten der verknüpften Tabelle; Rollups über Rollups oder Formeln gibt es nicht
     (keine Zyklen).
3. [FEST] **Prüfung der Definition** mit eigenen Codes: `rollup.relation`, `rollup.field`, `rollup.aggregate`, `rollup.result`.
4. [FEST] **Berechnung als korrelierte SQL-Unterabfrage** (`packages/data-engine/src/rollups.ts`), nur aus IDs gebildet (Regel 5):
   - Einträge im Papierkorb und gelöschte n:m-Zuordnungen zählen nicht.
   - Leere Mengen: Anzahl und Summe 0, Minimum und Maximum leer, „alle Ja“ leer, „mindestens ein Ja“ Nein.
   - Das Laufzeitmodell kennt dafür die Speicherart `rollup` mit dem fertigen Ausdruck. Filter und Sortierung verwenden ihn
     direkt (`fieldExpr`); der Feldtyp liefert die Operatoren des Ergebnistyps (Ja/Nein: nur gleich/ungleich/leer).
5. [FEST] **Kein gespeicherter Wert:** Rollups sind keine `readableFields`. Sie gehen nicht ins Journal, nicht in die
   Synchronisation und nicht in Exporte zum Wiedereinlesen. Beim Lesen ergänzt `attachRollups` die Werte (eine Abfrage je
   500 Einträge), bevor Formeln berechnet werden. Formeln dürfen Rollups verwenden.
6. [EMPFEHLUNG] **Studio:** Typ „Zusammenfassung“ in der Gruppe „Berechnet“.
   - Der Dialog bietet nur passende Verknüpfungen, Felder und Zusammenfassungen an (`rollupSources`, `rollupTargetFields`,
     `rollupAggregatesFor`).
   - Ändern ist jederzeit sicher (keine Spalte).
   - Felder und Verknüpfungen, die ein Rollup verwendet, lassen sich erst nach Anpassen des Rollups entfernen
     (`studio.rollup_in_use`).
   - Der KI-Entwurf legt keine Rollups an; sie brauchen eine bestehende Verknüpfung.

## Folgen

- Positiv: Zusammenfassungen sind filter- und sortierbar und gehen auch über n:m. Werte sind nie veraltet, weil nichts
  gespeichert wird.
- Negativ: Jede Abfrage mit Rollup-Spalten rechnet die Unterabfragen neu. Bei sehr großen verknüpften Tabellen kann das
  spürbar werden.
  - [ANNAHME] Bis etwa 100 000 Einträge reicht der vorhandene Index auf der Verknüpfungsspalte.
  - [OFFEN] Ein Zwischenspeicher wäre ein eigener Schritt.
- Formeln mit `SUMME([…].[…])` bleiben gültig. Für Neues ist die Zusammenfassung der empfohlene Weg.

## Prüfung

- `packages/app-service/test/rollups.test.ts`:
  - SQL-Ergebnisse gegen eine Berechnung im Speicher (alle Zusammenfassungen, n:m beidseitig, Papierkorb);
  - Filtern und Sortieren;
  - nicht schreibbar;
  - Prüfcodes;
  - Studio mit `studio.rollup_in_use`.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0087“: Zusammenfassung im Studio anlegen und veröffentlichen, Wert in Liste und
  Formular, Sortieren nach der Spalte.
