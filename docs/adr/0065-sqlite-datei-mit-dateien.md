# ADR-0065: Die SQLite-Datei enthält die gesamte Datenbank – auch Anhänge und Bilder

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Ersetzt:** ADR-0064 Punkt 3 („Ohne Anhänge und Bilder“); alle übrigen Punkte von ADR-0064 gelten weiter
- **Umkehrkosten:** gering (zusätzliche Tabelle nur in der gespeicherten Datei; Speicherung im Browser unverändert)

## Kontext

Nach ADR-0064 präzisiert der Anwender: gemeint ist **die gesamte Datenbank** als SQLite-Datei. Gewählt wurde „Alles in einer Datei“.
Im Browser liegen Dateiinhalte (Anhänge, Bilder) außerhalb von SQLite im Blob-Store (ADR-0027); die `.sqlite3` aus ADR-0064 enthielt
deshalb nur deren Metadaten (`_forge_blob`).

## Entscheidung

1. [FEST] **Einbetten beim Speichern:** Die gespeicherte Datei erhält die Tabelle `_forge_blob_content (sha256 TEXT PRIMARY KEY, data BLOB)`
   mit dem Inhalt jeder registrierten Datei. Eingebettet wird in einer temporären Kopie; die geöffnete Datenbank bleibt unverändert.
   Zusammen mit `_forge_blob` (Größe, MIME-Typ) ist jede Datei auch mit fremden SQLite-Werkzeugen lesbar.
2. [FEST] **Entnehmen beim Öffnen:** `verifySqlite` liest die eingebetteten Dateien, prüft jede gegen ihre SHA-256 (veränderte → Ablehnung),
   übergibt sie wie beim Backup an den Blob-Store und gibt die Datenbank **ohne** die Tabelle zurück – im Browser liegt die Tabelle nie.
3. [FEST] Dateien, die schon im Browser fehlten, werden beim Speichern gezählt und beim Öffnen als Hinweis gemeldet.
4. [FEST] Das SQL dafür liegt in `data-engine` (`writeEmbeddedBlobs`, `readEmbeddedBlobs`, `dropEmbeddedBlobs`).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Ohne Dateien (ADR-0064 Punkt 3) | nicht „die gesamte Datenbank“ |
| Dateien dauerhaft in SQLite speichern (statt Blob-Store) | ändert die Speicherarchitektur (ADR-0027) und belastet jede Transaktion; für das Ziel nicht nötig |
| Dateien als zweite Datei neben der `.sqlite3` | wieder mehrere Dateien; Safari kann keinen Ordner beschreiben |

## Folgen

- Die Datei ist so groß wie Datenbank plus alle Dateien und entsteht im Arbeitsspeicher (wie das Backup-Paket).
- [ANNAHME] Nach dem Entfernen der Tabelle bleiben freie Seiten in der geöffneten Datenbank; SQLite verwendet sie für neue Daten wieder.
  [OFFEN] Verdichten (VACUUM) außerhalb einer Transaktion erfordert eine Erweiterung des Speicher-Ports – per eigenem ADR, falls nötig.
- Bei eingeschaltetem Backup-Schutz bleibt die Funktion gesperrt (ADR-0064 Punkt 2) – mit Dateien wiegt das noch schwerer.
