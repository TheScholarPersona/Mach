# ADR-0057: n:m-Verknüpfungen

- **Status:** Akzeptiert
- **Kategorie:** [FEST]
- **Datum:** 2026-12-07
- **Umkehrkosten:** mittel (Definitionsformat: `options.multiple`; gespeicherte Zuordnungen in den Verknüpfungstabellen)

## Kontext

Das Speicherformat für n:m stand seit 0.1 (Verknüpfungstabelle je Beziehung, Doku 03), Lesen, Schreiben und Oberfläche fehlten (Doku 11 §4.3, eingeplant für 0.7).
Life OS braucht n:m: Visionen, Ziele und Journal-Einträge beziehen sich auf mehrere Lebensbereiche, ohne Inhalte zu duplizieren. Der Anwender hat entschieden, n:m vorzuziehen.

## Entscheidung

1. [FEST] **Kennzeichen in der Definition:** Das Ausgangsfeld einer `many_to_many`-Beziehung trägt `options.multiple: true` – genau dann (semantische Prüfung
   `relation.multiple`; Rückwärtsfelder tragen es nie; n:m-Felder sind nie eindeutig). So kennt jede Stelle, die den Feldtyp aus der Definition liest
   (Oberfläche, Export, Rückgängig, Automationen), die Wertform, ohne die Beziehung nachzuschlagen.
2. [FEST] **Wert:** sortierte, eindeutige Liste von Datensatz-IDs (wie Mehrfachauswahl), leer = `null`. JSON, Journal (`values`/`before`) und Export verwenden diese Liste.
3. [FEST] **Speicherung:** in der Verknüpfungstabelle (`left_id`, `right_id`, `position`, `_deleted_at`, `_hlc`). Entfernte Zuordnungen werden als gelöscht markiert
   (sync-fähig, ADR-0010), erneut gewählte wiederbelebt. Schreiben in derselben Transaktion wie der Eintrag; Journal-Eintrag wie bei jedem Feld.
4. [FEST] **Lesen** über eine korrelierte Unterabfrage in der gemeinsamen Spaltenliste – alle Lesewege (Abfrage, Einzeleintrag, Export, Formeln, Migration)
   erhalten den Wert ohne Sonderweg. Zuordnungen auf Einträge im **Papierkorb zählen nicht**; nach dem Wiederherstellen sind sie wieder da.
5. [EMPFEHLUNG] **Filter** wie bei Mehrfachauswahl: „enthält eines von“, „enthält alle“, „leer“, „nicht leer“. **Sortieren und Gruppieren** (Dashboards) nach n:m-Feldern
   gibt es nicht; die Prüfung meldet das verständlich.
6. [FEST] **Löschregeln:** „verhindern“ blockiert, solange ein lebender Eintrag zuordnet; „leeren“ blendet die Zuordnung aus (kommt beim Wiederherstellen zurück);
   „mitlöschen“ legt die zuordnenden Einträge in den Papierkorb. Endgültiges Löschen entfernt die Zuordnungen des Eintrags.
7. [EMPFEHLUNG] **Oberfläche:** Im Studio beim Anlegen einer Verknüpfung „genau ein Eintrag (n:1)“ oder „mehrere Einträge (n:m)“. Im Formular wählbare Chips
   (ab 8 Einträgen mit Filter), in Listen die Namen kommagetrennt. CSV-Export schreibt Namen kommagetrennt; JSON-/CSV-Import löst Namen oder IDs auf.

## Folgen

- Das Definitionsschema v1 erlaubt `options.multiple` bei Referenzfeldern (`pnpm gen`, ADR-0022); bestehende Definitionen sind unverändert gültig.
- [OFFEN] Formeln über n:m (Aggregate), Graph-Ansicht und Mind zeigen n:m-Zuordnungen noch nicht; Filter-Baukasten bietet die Operatoren noch nicht an.
