# ADR-0025: Volltextsuche mit SQLite FTS5, ein Index je Tabelle

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0019](0019-query-ast-statt-sql.md) (Abfragen als AST), Dokument 03 (Datenmodell)
- **Umkehrkosten:** gering (Index ist abgeleitet und jederzeit neu aufbaubar; keine Fachdaten betroffen)

## Kontext

Die Suche in Ansichten lief bisher als `LIKE '%…%'` über alle Textspalten: kein Index, langsam bei vielen Einträgen und langen Texten, ohne Umlaut-Toleranz und ohne Trefferauszug.
Für die Nexus-Startseite (Paritätsliste Zeile 11) wird eine schnelle, app-übergreifende Suche mit Auszügen gebraucht. Die verwendete SQLite-WASM-Version enthält FTS5 (geprüft 2026-11-30).

## Entscheidung

1. [EMPFEHLUNG] Je Fachtabelle eine FTS5-Tabelle `f_<tblId>` (Name nur aus der ID, Regel 5) mit einer Spalte `body`; `rowid` = `rowid` der Fachtabelle. Tokenizer `unicode61 remove_diacritics 2` (Groß/Klein und Akzente egal: „mull“ findet „Müller“).
2. [EMPFEHLUNG] Inhalt von `body`: Text, Langtext, E-Mail, Telefon, Webadresse sowie die **Bezeichnungen** von Einfachauswahlen (Suche nach „Diesel“ findet den Eintrag). Zahlen, Beträge und Verknüpfungen sind nicht Teil des Index [OFFEN].
3. [FEST] Synchron gehalten über Trigger (Einfügen, Ändern, Löschen) – damit bleiben auch Wiederherstellen, endgültiges Löschen und Importe ohne Sonderwege konsistent. Gelöschte (Papierkorb-)Einträge filtert die Abfrage über die Fachtabelle.
4. [EMPFEHLUNG] Die Trigger tragen eine **Signatur** (Hash über Tabellen-ID und `body`-Ausdruck) im Namen. Ändert sich die Feldliste oder eine Auswahlbezeichnung, passt die Signatur nicht mehr und der Index wird neu aufgebaut. Kein Plattform-Schema-Update nötig; bestehende Arbeitsbereiche erhalten den Index beim ersten Öffnen der App.
5. [FEST] Migrationen entfernen die Such-Trigger vor Spaltenänderungen (wie die Views) und bauen den Index danach neu auf.
6. [EMPFEHLUNG] Semantik der Suche: jedes Wort der Eingabe muss als **Wortanfang** vorkommen (UND-Verknüpfung, Präfixsuche). Eingaben werden als Phrasen gequotet – FTS-Syntax des Anwenders wird nicht ausgewertet. Enthält die Eingabe kein Wortzeichen (z. B. „%“), gilt die bisherige Teilstringsuche.

## Folgen

- Änderung gegenüber vorher: Treffer **mitten im Wort** („pfel“ in „Apfel“) werden nicht mehr gefunden. Dafür findet die Suche Wortanfänge in langen Texten schnell und umlauttolerant.
- Die Datenbank wird um den Index größer (etwa die Größe der Textinhalte).
- Trefferauszüge (`snippet`) werden mit Steuerzeichen markiert und in der Oberfläche als Textknoten dargestellt (kein `innerHTML`, Regel 4).
