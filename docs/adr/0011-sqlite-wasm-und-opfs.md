# ADR-0011: Offizielles SQLite-WASM mit OPFS im Web Worker

- **Status:** Vorläufig (bis Spike S1)
- **Kategorie:** [ANNAHME]
- **Datum:** 2026-11-28
- **Umkehrkosten:** gering (hinter StoragePort)

## Entscheidung

- `@sqlite.org/sqlite-wasm`, Version gepinnt, `.wasm` in `forge.html` eingebettet ([ADR-0021](0021-single-file-build.md)).
- VFS `opfs-sahpool` in einem Dedicated Worker (benötigt keine COOP/COEP-Header, Safari-tauglich – zu bestätigen).
- Ein Leader-Tab pro Workspace (Web Locks); weitere Tabs zunächst nur mit Hinweis.
- `navigator.storage.persist()` anfordern, Status anzeigen.
- Fallback: `wa-sqlite` mit IndexedDB-VFS.

## Zu prüfen in Spike S1

1. Funktion in Safari macOS, iPadOS, iOS (aktuelle und Vorversion), Chrome, Firefox.
2. Dauerhaftigkeit nach Neustart, Update, Speicherdruck.
3. Leistung: 10 000 Inserts in einer Transaktion, Abfrage mit Filter auf 100 000 Zeilen.
4. Verfügbarkeit von FTS5 und JSON-Funktionen im Build.
5. `VACUUM INTO` bzw. Serialisierung für Snapshots.

## Alternativen

| Alternative | Warum nicht (vorerst) |
|---|---|
| VFS `opfs` | benötigt SharedArrayBuffer und COOP/COEP; erschwert Hosting und Einbettung |
| `sql.js` | nur im Speicher; ganze Datei muss bei jeder Änderung geschrieben werden |
