# ADR-0061: Mehrere Datenbanken im Browser, Öffnen und Speichern als Datei

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (Verzeichnisdatei und zusätzliche OPFS-Dateien; die erste Datenbank bleibt unverändert, kein neues Datenformat)

## Kontext

Der Anwender möchte Datenbanken lokal speichern und im Frontend auswählen. Er nutzt **Safari** (iPhone, iPad, Mac). ADR-0005 sieht mehrere
getrennte Arbeitsbereiche vor, gebaut war genau einer (`forge-workspace`). [ANNAHME] Safari erlaubt einer Webseite nicht, eine vom Anwender
gewählte Datei dauerhaft selbst zu beschreiben (File System Access API nur in Chromium); eine automatisch nachgeführte Datei auf der Festplatte
scheidet damit aus.

## Entscheidung

1. [FEST] **Mehrere Datenbanken im OPFS**, verwaltet über ein Verzeichnis `cuong-databases.json` (ID, Name, Anlagezeitpunkt, aktive Datenbank).
   Fehlt es oder ist es beschädigt, gilt die bisherige einzelne Datenbank – CUONG OS startet immer.
2. [FEST] **Speicherorte nur aus der ID** (Projektregel 5): neue IDs `db_` + 10 Zeichen; Datei `/<id>.sqlite3` im bestehenden SAH-Pool,
   Dateien `forge-blobs-<id>`, Schnappschüsse `forge-snapshots-<id>`. Die erste Datenbank (`forge-workspace`) behält ihre bisherigen Orte –
   keine Migration bestehender Daten.
3. [FEST] **Wechseln mit Neuladen:** geöffnet ist genau eine Datenbank. Das Verzeichnis vermerkt die aktive, danach lädt die Seite neu; so
   beginnen Automationen, Relay-Verbindung und Zwischenspeicher sauber. Löschen nur für nicht geöffnete Datenbanken, nie die letzte.
4. [FEST] **Datei-Format = Backup-Format** (`.forgebackup`, verschlüsselt `.forgebackup.age`): Eine reine SQLite-Datei enthielte keine
   Dateien und Bilder. „Aus Datei öffnen …“ prüft die Datei wie beim Wiederherstellen und legt sie als **neue** Datenbank an (die geöffnete
   bleibt unberührt). „Speichern unter …“ erstellt ein Backup; der Dateiname trägt den Namen der Datenbank (`cuong-<name>-<zeit>.forgebackup`).
5. [EMPFEHLUNG] Höchstens 20 Datenbanken; Namen eindeutig ohne Rücksicht auf Groß- und Kleinschreibung, höchstens 60 Zeichen.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Datei auf der Festplatte automatisch nachführen (File System Access API) | in Safari nicht verfügbar; als Zusatz für Chrome/Edge später möglich |
| SQLite direkt auf einer Datei in iCloud Drive | Beschädigung, wenn die Cloud mitten im Schreiben oder auf zwei Geräten gleichzeitig abgleicht |
| Lokales Hilfsprogramm, das die Datei führt | muss immer laufen, nicht auf iPhone/iPad; passt zum Server in Roadmap DB6 |
| Wechseln ohne Neuladen | Worker-, Automations- und Relay-Zustand müssten vollständig zurückgesetzt werden – fehleranfällig bei geringem Nutzen |

## Folgen

- Mehrere Tabs teilen sich weiterhin einen OPFS-Pool; ein zweiter Tab bleibt wie bisher ohne dauerhaften Speicher.
- Eine aus einer Datei geöffnete Datenbank behält die Arbeitsbereich-ID des Backups. [OFFEN] Für die Synchronisation (Roadmap DB6) muss eine
  Kopie eine eigene ID erhalten, bevor sie mit einem Server abgleicht.
- [OFFEN] Automatisches Speichern in eine Datei für Chrome/Edge – nur bei Bedarf, per neuem ADR.
