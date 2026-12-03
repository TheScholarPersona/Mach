# ADR-0028: Dokumententresor – Versionen aus dem Journal, Vorschau ohne Lockerung der CSP

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0027](0027-datei-und-bildfelder.md) (Datei- und Bildfelder), [ADR-0021](0021-single-file-build.md) (Einzeldatei, CSP), [ADR-0025](0025-volltextsuche-fts5.md) (Volltextsuche)
- **Umkehrkosten:** gering

## Kontext

Studio 3.0 hat einen Dokumententresor mit Versionen (Paritätsliste Zeile 14). Gebraucht werden Versionen von Dokumenten, eine Vorschau und das Wiederfinden über Dateinamen –
ohne neue Speicherstrukturen und ohne die strikte CSP der Einzeldatei aufzuweichen.

## Entscheidung

1. [EMPFEHLUNG] **Versionen** eines Datei-/Bildfelds werden aus dem Journal abgeleitet (`payload.values[fieldId]` von `record.insert`/`record.update`), neueste zuerst.
   Keine eigene Versionstabelle. Frühere Dateien bleiben erhalten, weil die Aufräumregel (ADR-0027) keine Datei löscht, die das Journal noch erwähnt.
2. [EMPFEHLUNG] „Diese Version übernehmen“ setzt die Fassung nur ins Formular; gespeichert wird über den normalen Command (Journal, Rückgängig, Konfliktprüfung).
   Endgültiges Löschen eines Eintrags entfernt auch seine Versionen.
3. [FEST] **Vorschau** in FORGE nur für Bilder (`<img>` aus `blob:`) und Textdateien bis 2 MB (als Text über `textContent`, nie HTML).
   PDFs und andere Formate öffnen sich über „Öffnen / Teilen“ bzw. den Download im Systembetrachter (iPhone/iPad: Vorschau im Teilen-Dialog).
   Eine PDF-Anzeige in der App bräuchte `frame-src`/`object-src` für `blob:` (Lockerung der CSP, PDF-Skripte im Browser-Betrachter) oder pdf.js (≈ 1–2 MB in der Einzeldatei) – [OFFEN], Entscheidung bei Bedarf.
4. [EMPFEHLUNG] Dateinamen gehen in den Suchindex ein (aus den kodierten Verweisen per SQL extrahiert); Hash und MIME-Typ nicht.
5. [EMPFEHLUNG] Eingebaute Vorlage „Dokumententresor“ (Kategorien, Fristen-Kalender über „Gültig bis“, Überblick).

## Folgen

- Versionen kosten keinen zusätzlichen Speicher außer den Dateien selbst; sie sind so lange verfügbar wie das Journal (Sync-Kompaktierung später: [OFFEN] Versionsaufbewahrung festlegen).
- Inhalte von PDFs sind nicht durchsuchbar (Volltext aus PDF bräuchte einen Parser) – [OFFEN].
