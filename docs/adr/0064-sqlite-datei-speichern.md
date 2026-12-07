# ADR-0064: Datenbank lokal als SQLite-Datei speichern und wieder öffnen

- **Status:** Akzeptiert; Punkt 3 ersetzt durch [ADR-0065](0065-sqlite-datei-mit-dateien.md)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (zusätzliches Austauschformat; Backup-Format und Speicherung unverändert)

## Kontext

Der Anwender möchte „lokal SQLite-Dateien abspeichern“. Bisher entsteht eine Datei nur als Backup-Paket `.forgebackup` (ZIP mit
`workspace.sqlite`, JSON-Export, Dateien, Manifest; docs/architecture/09) oder als Schnappschuss-Download für Designer. Eine einzelne
`.sqlite3`-Datei lässt sich direkt mit SQLite-Werkzeugen öffnen (DB Browser for SQLite, Datasette, Python, `sqlite3`), ohne erst zu entpacken.
Der Anwender nutzt Safari auf iPhone, iPad und Mac; ein dauerhaft beschreibbarer Ordner steht dort nicht zur Verfügung (ADR-0061).

## Entscheidung

1. [FEST] **„Als SQLite-Datei speichern …“** im Bereich „Datenbanken“ legt die geöffnete Datenbank als eine Datei
   `cuong-<datenbank>-<zeitpunkt>.sqlite3` ab (`sqlite3_js_db_export`, konsistenter Stand; MIME `application/vnd.sqlite3`).
   Übergabe wie beim Backup: Teilen-Dialog auf Touch-Geräten („In Dateien sichern“), sonst Download.
2. [FEST] **Nur ohne Backup-Schutz.** Ist Backup-Schutz (ADR-0029) eingeschaltet, wird abgelehnt (`backup.sqlite_protected`) – eine
   unverschlüsselte Vollkopie würde den Schutz umgehen. Der Hinweis verweist auf „Speichern unter …“ (geschütztes Backup).
3. [FEST] **Ohne Anhänge und Bilder.** Dateiinhalte liegen außerhalb von SQLite (Blob-Store, ADR-0027). Ihre Anzahl wird beim Speichern
   gemeldet; vollständige Sicherungen bleiben das Backup-Paket.
4. [FEST] **Wieder öffnen** über „Aus Datei öffnen …“ (neue Datenbank) oder „Backup wiederherstellen“: Dateien mit SQLite-Kopf werden
   ohne Manifest geprüft (`verifySqlite`) – in einer temporären Datenbank: erst Erkennung als CUONG-OS-Datenbank (Plattformschema > 0 und
   genau ein Eintrag in `_forge_workspace`), dann Plattformmigration, `integrity_check`, `foreign_key_check`, Definitionen, Anzahl Einträge.
   Fehlende Anhänge werden als Hinweis gezeigt.
5. [FEST] **Fremde SQLite-Dateien werden abgelehnt und nie verändert.** Ohne die Erkennung würde die Plattformmigration Tabellen in einer
   fremden Datenbank anlegen. Das Einlesen fremder Tabellen ist ein eigenes Thema (Datenimport, ADR-0044).
6. [FEST] Das SQL der Erkennung liegt in `data-engine` (`forgeDatabaseInfo`), die Prüfung in `vault`, der Export im Dienst (Projektregel 3).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Nur das Backup-Paket (bisher) | ZIP muss erst entpackt werden; SQLite-Werkzeuge öffnen es nicht direkt |
| SQLite-Datei mit Anhängen als BLOB-Tabelle | verändert das Schema der Datei, bläht sie auf, Anhänge wären doppelt vorhanden |
| Fremde SQLite-Dateien beim Öffnen „übernehmen“ | würde fremde Dateien migrieren; Tabellen ohne App-Definition haben keine Bedeutung in CUONG OS |
| Datei laufend in einen Ordner schreiben (File System Access API) | in Safari nicht verfügbar (ADR-0061) |

## Folgen

- Die Datei enthält alles außer Dateiinhalten: Apps, Revisionen, Einträge, Papierkorb, Journal und Einstellungen (ohne Geheimnisse; beim
  Backup-Schlüssel nur den öffentlichen Teil).
- [OFFEN] Der Schnappschuss-Download (Designer) liefert ebenfalls `.sqlite3` ohne Rücksicht auf den Backup-Schutz – vereinheitlichen per eigenem ADR.
- [OFFEN] Fremde SQLite-Tabellen als neue App einlesen (Tabellen → App-Definition) – per eigenem ADR, falls gewünscht.
