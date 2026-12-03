# ADR-0016: Inhaltsadressierter Blob-Store außerhalb von SQLite

- **Status:** Akzeptiert (Umsetzung 0.2)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel

## Entscheidung

- Dateien und Bilder werden als Blobs unter ihrem SHA-256 abgelegt (OPFS-Verzeichnis `blobs/`, später Dateisystem oder Server).
- SQLite speichert nur Metadaten (`_forge_blob`) und Verweise im Feldwert (`[{blob, name, mime, size}]`).
- Blobs sind unveränderlich; Löschung nur über Garbage Collection nach Referenzprüfung und Karenzzeit.
- Synchronisation separat und idempotent nach Hash.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| BLOBs in SQLite | Datei wächst stark; Backups und Snapshots werden langsam; Sync-Journal würde Binärdaten enthalten |
| Pfadbasierte Ablage | Duplikate, Umbenennungsprobleme, keine Integritätsprüfung |
