# ADR-0027: Datei- und Bildfelder – Verweise im Feld, Bytes im Blob-Store

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Konkretisiert:** [ADR-0016](0016-blob-store.md) (Blob-Store), [ADR-0017](0017-backup-format.md) (Backup-Paket)
- **Umkehrkosten:** mittel (Format des Feldwerts steht in Datenbank, Export und Backups)

## Kontext

ADR-0016 legt fest, dass Dateien inhaltsadressiert außerhalb von SQLite liegen und SQLite nur Verweise speichert. Offen waren das genaue Format des Feldwerts,
die Prüfung von Verweisen, das Aufräumen und die Aufnahme ins Backup.

## Entscheidung

1. [FEST] Feldwert von `file` und `image` = Liste kodierter Verweise `sha256:größe:mime:name` (Name zuletzt, darf Doppelpunkte enthalten; bereinigt: keine Pfadteile, keine Steuerzeichen, ≤ 200 Zeichen).
   Damit bleibt der kanonische Wert eine Liste von Zeichenketten – Formeln, JSON-Export und Vorlagenformat brauchen keine neuen Werttypen.
2. [FEST] Bytes liegen im Blob-Store unter ihrem SHA-256 (Browser: OPFS `forge-blobs/<2 Zeichen>/<sha256>`). Beim Lesen wird der Hash geprüft; beschädigte Dateien gelten als nicht vorhanden.
3. [FEST] Ein Eintrag darf nur auf **registrierte** Dateien verweisen (`_forge_blob`); sonst `record.blob_missing`. Bilder: nur PNG, JPEG, GIF, WebP, AVIF – **kein SVG** (kann Skript enthalten).
   Grenzen je Feld: `maxFiles` (Standard 10, höchstens 50), `maxSizeMB` (Standard 25, höchstens 100).
4. [EMPFEHLUNG] Aufräumen nur für Dateien, die (a) von keinem Eintrag – auch nicht im Papierkorb – verwiesen werden, (b) im Journal nicht mehr vorkommen (sonst könnte „Rückgängig“ einen toten Verweis herstellen)
   und (c) älter als die Karenzzeit (7 Tage) sind. Endgültiges Löschen entfernt Journalspuren und macht Dateien damit aufräumbar. Nur Designer.
5. [FEST] Backups enthalten alle registrierten Dateien als `blobs/<sha256>`; Prüfsummen im Manifest, zusätzlich muss der Dateiname dem Inhalt entsprechen. Beim Wiederherstellen werden zuerst die Dateien abgelegt, dann die Datenbank ersetzt.
6. [EMPFEHLUNG] Vorlagen enthalten keine Dateien (Beispieldaten ohne Datei-/Bildwerte). [OFFEN] Vorlagen mit eingebetteten Dateien.
7. [EMPFEHLUNG] Schnappschüsse enthalten nur die Datenbank. Da Dateien unveränderlich sind und erst nach Karenzzeit aufgeräumt werden, funktionieren Schnappschüsse der letzten Tage auch mit Dateien.

## Folgen

- Gleiche Datei in mehreren Einträgen wird nur einmal gespeichert.
- Backups mit vielen Fotos werden groß; das Backup-Paket entsteht derzeit im Arbeitsspeicher [OFFEN: Streaming für sehr große Bestände].
- Der Systemzustand meldet fehlende Dateien (Verweis ohne Datei) und aufräumbaren Speicher.
