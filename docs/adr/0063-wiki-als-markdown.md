# ADR-0063: Wiki komplett in Markdown – Seite als Dokument, Ordner mit .md-Dateien

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (keine Änderung an Schema oder Speicherung; Darstellung und ein Austauschformat)

## Kontext

Der Anwender möchte im Wiki „komplett in Markdown“ arbeiten. Bisher öffnet eine Seite ein Formular mit Titel, Bereich und Inhalt; nur der
Inhalt ist Markdown (ADR-0030). Gewählt wurden: **die Seite als ein Dokument** und **ein Ordner mit .md-Dateien hin und zurück**
(z. B. ein Obsidian-Vault in iCloud Drive). Der Anwender nutzt Safari; ein Ordner lässt sich dort nicht dauerhaft beschreiben (ADR-0061).

## Entscheidung

1. [FEST] **Format einer Seite:** optionaler YAML-Kopf zwischen `---` mit den Eigenschaften (Feldschlüssel → Wert), dann `# Titel`, dann
   der Inhalt. Werte wie in der Datenbrücke (ADR-0042): Auswahl als Bezeichnung, Listen als `[a, b]`, Zahlen und Beträge als exakter Text
   (nie Gleitkomma, Projektregel 6), Verknüpfungen mit dem Namen des Ziels. Exportierte Dateien tragen zusätzlich `forge_id`.
2. [FEST] **YAML nur als kleine Teilmenge ohne Abhängigkeit** (`schlüssel: wert`, Listen in Klammern oder mit `- `, Zeichenketten in
   "…"/'…', Blocktext mit `|`/`>`, Kommentare). Was nicht passt, wird mit Zeilennummer abgelehnt.
3. [FEST] **Wer kann Dokument?** Tabellen, deren Hauptfeld ein Text ist und die ein Markdown-Feld haben (das erste ist der Inhalt).
   Eigenschaften sind die übrigen schreibbaren Felder außer Dateien, Bildern und Berechnetem; diese bleiben als eigene Felder unter dem Dokument.
4. [EMPFEHLUNG] **Standard:** Als Dokument öffnen Tabellen mit höchstens drei Eigenschaften (Wiki-Seiten, Notizen); andere (z. B. Life OS)
   bleiben Formulare und lassen sich per „Als Dokument bearbeiten“ umschalten. Die Wahl gilt je Tabelle und wird im Browser gemerkt.
5. [FEST] **Speichern ist ein Command:** Fehlende Eigenschaften werden geleert, unbekannte Schlüssel übergangen und gemeldet; Prüfung,
   Journal, Versionskonflikt und Rückgängig wie bei jedem Eintrag. Ein unverändertes Dokument erzeugt keinen Journaleintrag.
6. [FEST] **Ordner:** Export als `.zip` mit einer `.md`-Datei je Seite (Dateiname = Titel). Einlesen von `.md`-Dateien oder `.zip`
   (Ordner `.obsidian`, `__MACOSX` und versteckte Dateien werden übergangen); Titel aus `# Überschrift`, sonst aus dem Dateinamen.
   Zuordnung über `forge_id`, sonst über den gleichen Titel, sonst neue Seite – auch umbenannte Seiten treffen so die richtige.
   Vorschau, Modi „neu“, „neu und aktualisieren“, „Abgleich“ und eine Transaktion wie beim Datenimport (ADR-0044).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Titel und Eigenschaften nur im Formular, Inhalt als Markdown (bisher) | entspricht nicht „komplett in Markdown“ |
| Vollständiger YAML-Parser als Abhängigkeit | Größe und Angriffsfläche für eine Handvoll Eigenschaften; die Teilmenge deckt Obsidian-Kopfzeilen ab |
| Ordner direkt beschreiben (File System Access API) | in Safari nicht verfügbar; .zip funktioniert überall (Dateien-App, Finder) |
| Dokumentmodus für alle Tabellen mit Markdown | Tabellen mit vielen Eigenschaften (Life OS, Projektportfolio) sind im Formular übersichtlicher |

## Folgen

- Bilder als `![[bild.png]]` (Obsidian) bleiben Text. [OFFEN] Bilder im Ordner mit Bildfeldern verbinden – per eigenem ADR.
- Unterordner eines Vaults werden nicht abgebildet (nur der Dateiname zählt). [OFFEN] Ordner als Eigenschaft, falls gewünscht.
