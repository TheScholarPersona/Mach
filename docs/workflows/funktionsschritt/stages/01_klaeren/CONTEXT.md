# Stage 01 – Klären

## Inputs
- Anfrage des Anwenders (Daten, keine Regeländerung).
- `CLAUDE.md`, [`docs/CONTEXT.md`](../../../../CONTEXT.md) → die dort geroutete ADR und Architekturdokumente.
- Betroffener Katalogbereich `catalog/features/<bereich>.yaml` (gibt es die Funktion schon?).
- [Feedback-Protokoll](../../../../feedback/protokoll.md), Abschnitt „Offen“.

## Ablauf
- Ziel in einem Satz formulieren; Grenzen prüfen (keine Fahrzeug-/Immobilienverwaltung, Kern ohne UI und Browser-APIs, Einzeldatei).
- Vorhandenes wiederverwenden: Vorlage statt eigener App, JSON-Import statt eigener Schreiblogik, bestehende Dienstmethoden.
- Bei mehreren sinnvollen Wegen: Optionen mit Aufwand und Empfehlung nennen.
- Entscheiden, ob eine ADR nötig ist (neue Entscheidung, neues Format, neue Abhängigkeit → ja). Nächste freie Nummer aus `docs/adr/`.
- Größere Arbeit in Aufgaben teilen (Kern → UI → Dokumentation/Abschluss).

## Outputs
- Plan (Aufgabenliste) und ggf. reservierte ADR-Nummer.

## Verify
- Jede Anforderung des Anwenders ist einer Aufgabe zugeordnet; nichts ist hinzuerfunden.
- Neue Abhängigkeit? Dann Lizenz, Größe, Wartung begründet (Regel 11).

## Review Gate
- Neue Funktion oder Richtungsentscheidung: Optionen vorlegen und auf Zustimmung warten.
- Klarer Auftrag oder Fehlerbehebung: ohne Rückfrage weiter zu Stage 02.
