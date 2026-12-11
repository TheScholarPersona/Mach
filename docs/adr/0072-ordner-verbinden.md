# ADR-0072: Ordner verbinden – Markdown-Notizen direkt mit einem Ordner abgleichen (Chrome/Edge)

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-11
- **Umkehrkosten:** gering (Verbindung und Abgleichstand liegen nur im Browser des Geräts; das Dateiformat ist das aus ADR-0063/0067)
- **Erweitert:** ADR-0063 (Markdown-Dokument), ADR-0067 (Austausch mit Obsidian)

## Kontext

Der Austausch mit Obsidian (ADR-0067) läuft über .zip-Export und -Import. Für die tägliche Arbeit mit einem Vault ist das umständlich.
Chrome und Edge bieten die File System Access API (`showDirectoryPicker`): eine Seite darf nach Zustimmung einen Ordner lesen und schreiben,
der Zugriff lässt sich als Handle in IndexedDB merken. Safari bietet das nicht (bereits in ADR-0061/0063 vermerkt). Ein eigener
Synchronisationsserver (ADR-0013, Zielbild) bleibt langfristig der Weg für mehrere Geräte; er wird hier nicht umgesetzt.

## Entscheidung

1. [FEST] **„Ordner …“** in der Werkzeugleiste von Notiz- und Wiki-Tabellen (`noteLayout`), nur wenn der Browser `showDirectoryPicker`
   anbietet. Gewählt werden der Ordner, „Unterordner nach“ (wie beim Export) und für den ersten Abgleich, welche Seite bei Abweichungen gilt.
2. [FEST] **Verbindung je Gerät:** Handle, Einstellungen und Abgleichstand liegen in IndexedDB (`cuong-folder-links`), Schlüssel
   Arbeitsbereich + App + Tabelle. Nichts davon gelangt in die Datenbank, in Exporte oder in den Code.
3. [FEST] **Abgleichstand** je Datei: Pfad, Eintrags-ID, SHA-256 der Datei und Version des Eintrags beim letzten Abgleich. Damit plant
   `planFolderSync` (rein, in `@forge/app-service`) je Datei: nur Datei geändert → einlesen; nur Eintrag geändert → schreiben; beide → Konflikt;
   Datei gelöscht → Eintrag löschen (in den Papierkorb, mit Rückgängig); Eintrag gelöscht → Datei löschen; neue Dateien → neue Einträge;
   neue Einträge → neue Dateien.
4. [FEST] **Konflikte werden nie automatisch überschrieben.** Sie bleiben offen, bis im Dialog je Datei „Ordner“, „CUONG OS“ oder „Später“
   gewählt wird; die Schaltfläche zeigt die Zahl offener Konflikte.
5. [FEST] **Umbenennen und Verschieben** im Ordner (z. B. in Obsidian) erkennt der Abgleich an `forge_id` im Dateikopf: gleiche ID → derselbe
   Eintrag. Eine Kopie einer noch vorhandenen Datei wird ein neuer Eintrag.
6. [FEST] **Erstes Verbinden:** Dateien mit `forge_id` oder eindeutig gleichem Titel werden dem Eintrag zugeordnet; bei gleichem Inhalt nur
   verbunden, sonst entscheidet die gewählte Seite. Höchstens 5000 Markdown-Dateien je Ordner; versteckte Ordner (.obsidian, .trash) werden
   übersprungen. Eine fehlerhafte Datei verhindert den Abgleich und wird gemeldet.
7. [FEST] Einlesen und Schreiben nutzen dieselben Funktionen wie Import und Export (`importDocuments` mit fester ID, `exportDocuments`);
   jede Änderung läuft als Command mit Journal. Bilder unter `attachments/` werden nur gelesen, wenn ein Eintrag sie braucht.
8. [EMPFEHLUNG] **Automatisch** alle 30 Sekunden und beim Zurückkehren ins Fenster, solange kein Dialog offen ist; „Jetzt abgleichen“ im Dialog.
   Ohne Erlaubnis (nach Neustart des Browsers) fragt erst ein Klick erneut nach.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Nur .zip-Austausch (ADR-0067) | bleibt bestehen, ist aber für tägliches Arbeiten zu umständlich |
| Ordner als Speicher statt der Datenbank | Formeln, Verknüpfungen, Journal und Rückgängig brauchen die Datenbank; der Ordner ist eine Spiegelung |
| Änderungszeit statt Prüfsumme | Kopieren und Synchronisationsdienste ändern Zeiten ohne Inhaltsänderung |
| Letzte Änderung gewinnt | verliert unbemerkt Text, wenn beide Seiten geändert wurden |
| Eigener Synchronisationsserver jetzt | größer; bleibt Zielbild (ADR-0013) |

## Folgen

- Funktioniert in Chrome und Edge (Desktop); Safari und iPhone zeigen die Schaltfläche nicht und nutzen weiter .zip.
- Der Abgleichstand ist geräteweise; zwei Geräte mit demselben Ordner (z. B. über iCloud) gleichen jeweils für sich ab.
- [OFFEN] Abgleich für mehrere Geräte über einen eigenen Server (ADR-0013).
- [OFFEN] Löschen von Anhängen im Ordner, wenn sie im Eintrag entfernt wurden.
