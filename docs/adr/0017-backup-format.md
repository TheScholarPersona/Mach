# ADR-0017: Backup-Format `forgebackup`

- **Status:** Akzeptiert (Verschlüsselung: vorläufig bis Spike S4)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel bis hoch (alte Backups müssen lesbar bleiben)

## Entscheidung

- ZIP mit `manifest.json` (Prüfsummen), `workspace.sqlite`, `export/` (JSON/NDJSON), `blobs/`, `README.txt`.
- SQLite und JSON redundant enthalten; beim Prüfen gegeneinander abgeglichen.
- Verschlüsselung optional: AES-256-GCM, Schlüsselableitung PBKDF2-SHA-256 (≥ 600 000 Iterationen) oder Argon2id; alternativ age. Endgültige Wahl in Spike S4. Containerformat offen dokumentiert, Referenzskript zur Entschlüsselung ohne FORGE.
- Formatversion im Manifest; Leser für alle früheren Versionen bleiben erhalten.

Details: [09](../architecture/09-backup-und-wiederherstellung.md).
