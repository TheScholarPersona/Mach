# ADR-0004: SQLite als primärer operativer Speicher

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (SQLite-Präferenz: [FEST], Handover §7)
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel (dank JSON-Export und StoragePort)

## Kontext

Frage 2 aus Handover §16: SQLite operativ oder nur als Archivformat?

## Entscheidung

SQLite ist auf allen Plattformen der **operative** Speicher (Browser über WASM, später nativ und auf dem Server). Zusätzlich gibt es einen vollständigen **JSON-Export** als zweites, offenes Format. SQLite wird **ab 0.1** verwendet (Abweichung vom Handover, wo SQLite für 0.2 vorgesehen ist).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| IndexedDB operativ, SQLite als Export | zwei Datenmodelle; Abfragen und Integrität müssten selbst gebaut werden |
| `localStorage` im MVP | Größenlimit, keine Transaktionen, Wegwerfarbeit, erzwungene Migration aller frühen Daten |

## Konsequenzen

- Spike S1 (WASM/OPFS) ist Voraussetzung für das MVP.
- Eine Engine für Tests, Browser, CLI und Server: höhere Testtreue.
