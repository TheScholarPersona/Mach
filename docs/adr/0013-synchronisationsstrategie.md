# ADR-0013: Synchronisationsstrategie

- **Status:** Vorgeschlagen
- **Kategorie:** [OFFEN] (Technologie), [EMPFEHLUNG] (Vorgehen)
- **Datum:** 2026-11-28
- **Entscheiden bis:** Beginn von 0.7
- **Umkehrkosten:** mittel, solange hinter SyncPort

## Entscheidung (Vorgehen)

1. Bis 0.6 keine Synchronisation; Datei-Export/-Import und Backup (Variante F).
2. Datenmodell ab 0.1 sync-fähig (ADR-0010).
3. Favorit für 0.7: eigener operationsbasierter Sync über einen schlanken, selbst betriebenen Relay-Server; feldweises LWW mit HLC; Definitionen mit linearer Historie und manuellem Konfliktdialog.
4. Spike S5 prüft PowerSync, ElectricSQL, cr-sqlite gegen die Anforderungen dynamisches Schema und Definitions-Sync. Eine passende fertige Lösung hat Vorrang vor dem Eigenbau.
5. Ausgeschlossen: Synchronisation der aktiven SQLite-Datei über Cloud-Ordner ([FEST]); CloudKit als Grundlage (Apple-Abhängigkeit); CouchDB als Primärspeicher (nicht relational).

Details: [06](../architecture/06-persistenz-und-synchronisation.md).
