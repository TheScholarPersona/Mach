# ADR-0005: Eine SQLite-Datenbank pro Workspace

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel bis hoch

## Kontext

Fragen 3 und 4 aus Handover §16. Beziehungen zwischen Apps sind gefordert (§5.2).

## Entscheidung

Ein Workspace = eine SQLite-Datei mit allen Apps + ein Blob-Store. Mehrere, vollständig getrennte Workspaces sind möglich. Beziehungen zwischen Apps sind normale Fremdschlüssel. Der Export einer einzelnen App ist eine Funktion (Extraktion), kein Speicherprinzip.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Eine Datei pro App | keine Fremdschlüssel und Transaktionen über Dateigrenzen; Backup in mehreren Teilen |
| Eine Datei pro Tabelle | noch stärker als oben |

## Konsequenzen

- Größere Datei; ein Fehler betrifft potenziell alle Apps → Integritätsprüfung, Snapshots.
- App-Export muss fremde Referenzen auflösen (0.9).

## Überprüfung

Wenn ein Workspace deutlich über 1 GB wächst oder Apps verschiedene Freigabeprofile brauchen.
