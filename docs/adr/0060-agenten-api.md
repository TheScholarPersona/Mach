# ADR-0060: KI-Agenten über die lokale REST-API

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (Erweiterung des Relays und der Brücke; Vorschläge liegen in den Arbeitsbereich-Einstellungen, kein neues Datenformat)

## Kontext

Der Anwender möchte mit KI-Agenten (z. B. Claude Code, eigene Skripte) mit CUONG OS arbeiten. Vorgaben des Anwenders: nur die bestehende
REST-API erweitern (kein MCP-Server), Rechte **je Tabelle wählbar**, Agenten laufen **lokal auf dem Rechner**. CUONG OS ruft selbst keine KI auf.

## Entscheidung

1. [FEST] **Weg:** Agenten sprechen das lokale Relay (`cuong-os-relay.mjs`, ADR der REST-API) mit Zugangsschlüssel an. Ausgeführt wird im geöffneten
   CUONG OS über die bestehende Brücke; ohne geöffnetes CUONG OS gibt es keine Antwort. Kein Cloud-Zugang, kein MCP.
2. [FEST] **Selbstbeschreibung:** `GET /api/openapi.json` liefert OpenAPI 3.1 – nur freigegebene Tabellen, Feldschlüssel statt interner IDs,
   Pflichtfelder, Auswahlwerte als `enum`, Beträge und Dezimalzahlen als exakter Text (Projektregel 6), Schreibpfade nur, wo erlaubt.
3. [FEST] **Freigabe je Tabelle:** `read` (lesen), `propose` (lesen, Ändern nur als Vorschlag), `write` (direkt schreiben). `propose` gibt es nur für
   die REST-API; HTML-Apps behalten `read`/`write`.
4. [FEST] **Vorschläge:** Schreiben auf `propose`-Tabellen wird sofort geprüft (`record.invalid` bei Fehlern) und als Vorschlag gespeichert
   (Antwort **202**). Der Mensch sieht ihn mit Begründung unter „Integrationen → Vorschläge von Agenten“, gibt frei oder lehnt ab (mit Notiz).
   Freigabe führt einen normalen Command aus (Transaktion, Journal, Rückgängig); Ändern wirkt auf den aktuellen Stand. Über einen Vorschlag wird genau
   einmal entschieden (`proposal.decided`). Höchstens 500 offene, 200 erledigte werden aufbewahrt (`proposal.too_many` → 429).
5. [FEST] **Kennung und Begründung:** Kopfzeile `X-Agent` (bereinigt: `[a-z0-9-]`, ≤ 40, sonst `relay`) wird zum Akteur `api:<agent>` im Journal;
   `X-Reason` (≤ 2000 Zeichen) begleitet den Vorschlag. Agenten sehen über `GET /api/_proposals[/<id>]` nur ihre eigenen Vorschläge.
6. [EMPFEHLUNG] **Suche:** `GET /api/_search?q=…&limit=` durchsucht alle freigegebenen Tabellen (≤ 50 Treffer je Tabelle), damit Agenten Einträge
   finden, ohne jede Tabelle einzeln abzufragen.

## Folgen

- Agenten können lesen und mitarbeiten, ohne dass Daten ohne Zustimmung geändert werden; jede ausgeführte Änderung ist zuzuordnen und umkehrbar.
- Die Kennung ist eine Selbstangabe des Agenten, keine Authentifizierung; Zugriffsschutz bleibt der Zugangsschlüssel des Relays.
- [OFFEN] MCP-Server, entfernte Agenten und Schlüssel je Agent – erst bei Bedarf, per neuem ADR.
