# 09 – Backup- und Wiederherstellungskonzept

## 0. Umsetzungsstand (2026-11-28)

**Umgesetzt** in `@forge/vault` und in `forge.html` (Bereich „Daten & Sicherung“): Backup-Paket gemäß §3 (unverschlüsselt), Prüfung gemäß §4 Schritte 1–3 inklusive `integrity_check`, `foreign_key_check`, Definitionsprüfung und Abgleich SQLite ↔ JSON je Tabelle, Wiederherstellung mit automatischer Sicherung des bisherigen Stands, CSV-Export, Anzeige „Letztes Backup“ mit Warnung ab 7 Tagen. Auf iPhone/iPad werden Dateien über den Teilen-Dialog übergeben („In Dateien sichern“).

**Erkenntnisse bei der Umsetzung:**
- `sqlite3_deserialize` macht eine Datenbank zur **reinen Arbeitsspeicher-Datenbank**. Für OPFS wird beim Wiederherstellen deshalb die **Datei ersetzt** (`importDb`) und die Datenbank neu geöffnet. E2E prüft: wiederherstellen → weiter schreiben → neu laden → alles da.
- Ein Backup trägt die Geräte-ID des Ursprungsgeräts. Beim Wiederherstellen **behält das Gerät seine eigene ID**; das Ursprungsgerät wird als fremd markiert (wichtig für die spätere Synchronisation).
- JSON-Export und SQLite-Schnappschuss müssen denselben Stand zeigen; ändert sich das Journal dazwischen, wird das Backup neu erstellt.

**Einzelne SQLite-Datei (seit 2026-12-07, ADR-0064):** „Als SQLite-Datei speichern …“ liefert die gesamte geöffnete Datenbank als `.sqlite3` – Dateiinhalte eingebettet in `_forge_blob_content` (ADR-0065), nur ohne Backup-Schutz. Beim Öffnen wird eine Datei mit SQLite-Kopf ohne Manifest geprüft (§4 Schritt 2, ohne JSON-Abgleich), eingebettete Dateien werden gegen ihre SHA-256 geprüft und in den Blob-Store übernommen; fremde SQLite-Dateien werden vor jeder Migration abgelehnt.

**Schnappschüsse (seit 2026-11-30):** im OPFS abgelegt (letzte 5) vor jeder Veröffentlichung im Studio und vor Plattform-Updates; Herunterladen als `.sqlite3` und Wiederherstellen (mit Integritätsprüfung und vorheriger Sicherung des aktuellen Stands) unter „Daten & Sicherung“.

**Offen:** Verschlüsselung (Spike S4), Wiederherstellung aus dem JSON-Export allein (§4 Schritt 5), „als neuen Workspace öffnen“ (erfordert mehrere Workspaces, D5), monatliche Probe-Wiederherstellung mit Protokoll, `forge-cli backup verify`.

## 1. Grundsätze

- **[FEST]** Vollständige Datensicherung und Wiederherstellung, unabhängige und überprüfbare Backups, regelmäßige Wiederherstellungstests (Handover §2, §14).
- **[EMPFEHLUNG]** 3-2-1-Regel: drei Kopien, zwei Speicherarten, eine außer Haus. FORGE erleichtert das, erzwingt es aber nicht.
- **[EMPFEHLUNG]** Ein Backup muss **ohne FORGE** lesbar sein: SQLite-Datei und JSON-Export liegen nebeneinander, das Format ist dokumentiert.

## 2. Backup-Arten

| Art | Inhalt | Zeitpunkt | Speicherort | Ab |
|---|---|---|---|---|
| **Automatischer Snapshot** | SQLite-Schnappschuss (im Worker mit Fortschrittsanzeige; `VACUUM INTO` dauerte im Spike ~2 s bei 16 MB) | vor jeder Plattform- und Schemamigration, vor jedem Restore, vor Import | lokal (OPFS), die letzten *n* (Standard 10) | 0.1 |
| **Manuelles Backup-Paket** | vollständiges Paket (siehe §3) | auf Knopfdruck, mit Erinnerung | Download, Teilen-Dialog (iOS), Dateien-App, Cloud-Ordner des Anwenders | 0.1 (unverschlüsselt), 0.2 (verschlüsselt) |
| **JSON-Export** | Definitionen und Daten als offenes Format | auf Knopfdruck | wie oben | 0.1 |
| **Server-Backup** | Snapshot + Operationslog | periodisch auf dem Sync-Server | Server, plus extern | 0.7 |

## 3. Format des Backup-Pakets (`*.forgebackup`)

ZIP-Container (unkomprimiert für bereits komprimierte Blobs, sonst Deflate):

```
manifest.json                 Format, Versionen, Erstellzeit, Gerät, Prüfsummen aller Dateien (SHA-256)
workspace.sqlite              konsistenter Schnappschuss (VACUUM INTO / serialize)
export/
  workspace.json              Workspace-Metadaten
  apps/<appKey>/definition.json        aktive Revision
  apps/<appKey>/revisions/<n>.json     alle Revisionen
  apps/<appKey>/data/<tableKey>.ndjson eine Zeile pro Datensatz, kanonische Werte, Schlüssel = Feld-Keys + IDs
blobs/<sha256[0:2]>/<sha256>  Binärdateien
README.txt                    menschenlesbare Erklärung des Formats und wie man ohne FORGE darauf zugreift
```

Beispiel `manifest.json`:

```json
{
  "format": "forge.backup",
  "formatVersion": 1,
  "createdAt": "2026-11-28T12:00:00.000Z",
  "forgeVersion": "0.1.0",
  "platformSchemaVersion": 1,
  "workspaceId": "wsp_2k4m6n8p0q",
  "deviceId": "dev_7h9j1k3l5z",
  "journalHighWatermark": "1764331200000-0001-dev_7h9j1k3l5z",
  "encryption": null,
  "files": { "workspace.sqlite": { "sha256": "…", "size": 1048576 } }
}
```

Ist das Paket verschlüsselt, ist die ZIP-Datei selbst der verschlüsselte Inhalt eines dokumentierten Containers (siehe [07](07-sicherheit.md) §3); `manifest.json` ist dann nur innen vorhanden.

Die SQLite-Datei und der JSON-Export sind **redundant**. Das ist Absicht: Fällt eines der Formate aus (Fehler, inkompatible Version), ist das andere verfügbar. Beim Prüfen werden beide gegeneinander abgeglichen (Anzahl Datensätze, Stichproben-Hashes).

## 4. Wiederherstellung

1. Paket auswählen → entschlüsseln (falls nötig) → **Prüfsummen** aller Dateien prüfen.
2. `workspace.sqlite` in einen **temporären** Speicherort laden → `PRAGMA integrity_check`, `foreign_key_check`, Plattformversion prüfen und ggf. migrieren, Definitionen validieren, Abgleich mit JSON-Export.
3. Bericht anzeigen: Apps, Tabellen, Datensatzzahlen, Alter des Backups, Abweichungen.
4. Wahl: **als neuen Workspace öffnen** (Standard) oder **aktuellen Workspace ersetzen** (vorher automatischer Snapshot).
5. Fällt `workspace.sqlite` durch, wird aus dem JSON-Export rekonstruiert (Definitionen veröffentlichen, Daten importieren).

## 5. Wiederherstellungstests

| Test | Wo | Häufigkeit |
|---|---|---|
| Rundreise Backup → Restore → Vergleich (Daten, Definitionen, Blobs, Journal) | CI | jeder Commit |
| Restore von Backup-Fixtures aller früheren Versionen | CI | jeder Commit |
| Restore aus JSON-Export allein (ohne SQLite) | CI | jeder Commit |
| Beschädigte Pakete (abgeschnitten, falsche Prüfsumme, falsche Passphrase) werden sauber abgelehnt | CI | jeder Commit |
| **Probe-Wiederherstellung durch den Anwender** in einen temporären Workspace, mit Protokoll | App | Erinnerung monatlich; Datum der letzten erfolgreichen Probe sichtbar |
| `forge-cli backup verify <datei>` außerhalb des Browsers | manuell, automatisierbar | nach Bedarf |

## 6. Erinnerungen und Sichtbarkeit

- In der Statusleiste: „Letztes Backup: vor 3 Tagen", ab einer Schwelle (Standard 7 Tage) hervorgehoben.
- Bei ungeschütztem Browserspeicher (`persist()` abgelehnt) wird zusätzlich gewarnt.
- Vor jeder destruktiven Migration wird ein Backup-Paket angeboten (nicht nur der lokale Snapshot).
