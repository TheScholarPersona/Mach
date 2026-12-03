# ADR-0044: JSON-Export und -Import mit Vorschau, gezielter Markdown-Export

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** gering (neue Funktionen; Backup und Vorlagen bleiben unverändert)

## Kontext

Der Anwender wünscht Export und Import als JSON sowie einen selektiven Export als Markdown. Vorhanden waren: Backup (ganzer Arbeitsbereich, ersetzt beim Wiederherstellen alles),
Vorlage als JSON (Import erzeugt immer eine neue App) und CSV-Export ohne Import. Es fehlte der Datenaustausch mit einer **bestehenden** App und eine lesbare Ausgabe für Menschen.
Entscheidungen des Anwenders (2026-12-02): Import auch als **Abgleich mit Löschen**; Markdown für aktuelle Ansicht, markierte Einträge, einzelnen Eintrag und ganze App; Tabelle und Abschnitte wählbar.

## Entscheidung

1. [EMPFEHLUNG] **Format „forge.data“ (Version 1)** mit denselben Werten wie die Datenbrücke (ADR-0042): Feldschlüssel, Auswahl als Bezeichnung, [FEST] Beträge/Dezimalzahlen als exakter Text.
   Eine Datei enthält eine oder mehrere Tabellen einer App; beim Import wird auch eine schlichte JSON-Liste von Objekten (andere Werkzeuge) für eine gewählte Tabelle angenommen.
2. [EMPFEHLUNG] **Import in drei Modi:** nur hinzufügen, hinzufügen und aktualisieren, Abgleich. Zuordnung über die Eintrags-ID oder ein Feld (dessen Werte eindeutig sein müssen).
   [FEST] Beim Abgleich gehen fehlende Einträge in den **Papierkorb** (wiederherstellbar, Löschregeln der Verknüpfungen gelten) und nur nach ausdrücklicher Bestätigung.
3. [FEST] **Erst Vorschau, dann alles oder nichts:** Der Plan zählt neu/geändert/unverändert/übersprungen/Papierkorb und meldet Fehler mit Zeilennummer (Umwandlung, Pflicht, Regeln, Dubletten).
   Mit Fehlern wird nichts geändert. Ausführung in **einer** Schreibtransaktion mit Journal (Herkunft `import`), als Ganzes per „Rückgängig“ umkehrbar – ein Sammel-Command wie das Installieren
   einer Vorlage mit Beispieldaten (CLAUDE.md Regel 7). Berechnete und nicht schreibbare Felder (z. B. Rückwärtsseite einer Verknüpfung) stehen im Export, werden aber nicht importiert.
   Gültige, unbenutzte IDs aus der Datei bleiben erhalten (Rundlauf zwischen Arbeitsbereichen).
4. [EMPFEHLUNG] **Markdown nur als Export** (verliert Typen und Beträge): Tabelle (Spalten der Ansicht, Zahlen rechtsbündig, Zellen maskiert) oder Abschnitt je Eintrag (Feldliste,
   Markdown-Felder unverändert inkl. `[[Verweise]]`, Überschriften darin eine Ebene tiefer); optional YAML-Kopf. Verknüpfungen erscheinen mit Namen.
5. [EMPFEHLUNG] **Auswahl in der Liste** über Kästchen je Zeile (nur Tabellenansicht, nicht im Papierkorb); „Als Markdown“ zusätzlich im Formular eines Eintrags.

## Folgen

- [OFFEN] CSV-Import (gleicher Plan, anderes Einlesen) und Dateifelder im JSON-Austausch (derzeit nur Verweise auf Dateien, ohne Inhalt) folgen bei Bedarf; für vollständige Sicherung gilt das Backup.
- [ANNAHME] 50 000 Zeilen je Import genügen für den Einzelplatz; größere Bestände über Backup/Wiederherstellung.
