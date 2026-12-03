# ADR-0003: Hybrides Datenmodell

- **Status:** Akzeptiert (vorläufig bis Release 0.1)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Umkehrkosten:** hoch

## Kontext

Handover §7 nennt drei Varianten: physische Tabellen (A), generisches Metadatenmodell (B), hybrid (C). Anforderungen: SQL-Leistung, referenzielle Integrität, Lesbarkeit mit fremden Werkzeugen, dynamische Schemaänderungen, spätere Synchronisation.

## Entscheidung

Variante C:
- Definitionen als unveränderliche JSON-Revisionen in `_forge_app_revision`.
- Fachdaten in physischen `STRICT`-Tabellen `t_<tableId>` mit Spalten `c_<fieldId>`; n:m in `l_<relationId>`.
- Lesbare Views `v_<appKey>__<tableKey>` werden bei jedem Publish neu erzeugt.
- JSON nur für strukturierte Feldwerte (Mehrfachauswahl, Adresse, Anhänge).
- Synchronisation arbeitet auf dem Änderungsjournal, nicht auf den Tabellen (ADR-0010).

Details: [03](../architecture/03-datenmodell-und-sqlite.md).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| A ohne Metadatentabellen | Definitionen müssten anderswo liegen; keine Versionierung im selben Transaktionsraum |
| B (EAV oder ein JSON-Dokument pro Datensatz) | langsame Abfragen und Aggregationen, keine nativen Fremdschlüssel, Datei für fremde Werkzeuge kaum lesbar |

## Konsequenzen

- Strukturänderungen brauchen DDL und teils Tabellen-Neuaufbau → Migrationsplaner (ADR-0009).
- Die Datei ist mit DB Browser for SQLite, Datasette, Python usw. direkt auswertbar.

## Überprüfung

Wenn Spike-Messungen zeigen, dass Tabellen-Neuaufbau bei realistischen Datenmengen auf dem iPhone zu langsam ist (> 10 s bei 100 000 Zeilen).
