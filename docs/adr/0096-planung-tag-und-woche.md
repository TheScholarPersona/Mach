# ADR-0096: Planung für Tag und Woche

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung, Fokus), [FEST] (keine neue Datenstruktur, Verschieben als Command)
- **Datum:** 2026-12-18
- **Umkehrkosten:** gering (eine Seite, drei Dienstmethoden, eine Workspace-Einstellung; kein Schema, keine Migration)
- **Baut auf:** ADR-0085 (Fällig-Quellen), ADR-0088 (Aufgaben zentral), ADR-0089 (Kalender über alle Apps),
  Roadmap 2027, Etappe 2.0 („Tages-, Wochen- und Jahresplanung“).

## Kontext

Aufgaben (ADR-0088) zeigen alles Offene nach Fälligkeit, der Kalender (ADR-0089) zeigt einen Monat. Für die Planung eines Tages
oder einer Woche fehlen drei Dinge: eine Auswahl dessen, was heute wirklich zählt; ein schneller Weg, Aufgaben auf einen Tag zu
legen oder zu verschieben; und ein Blick darauf, wie viel vom Geplanten erledigt ist. Etappe 2.0 nennt Tages-, Wochen- und
Jahresplanung; dieser Schritt deckt Tag und Woche ab.

## Entscheidung

1. [FEST] **Keine neue Datenstruktur für Aufgaben.** Grundlage sind die Aufgabenquellen (ADR-0085/0088) und die Kalenderquellen
   (ADR-0089). Termine sind Einträge aus Kalenderquellen, die *keine* Aufgabenquellen sind; so erscheint nichts doppelt.
2. [EMPFEHLUNG] **Seite „Planung“** (Seitenleiste, Befehlsmenü) mit den Ansichten Tag und Woche (`planning(from, 1 | 7)`):
   - Tag: Fokus, Termine, Überfällig (nur heute), Aufgaben des Tages mit „+ Aufgabe“ für diesen Tag, Ohne Datum.
   - Woche: Montag bis Sonntag nebeneinander (auf schmalen Bildschirmen untereinander) mit Fokus, Terminen und Aufgaben; darunter
     Überfällig (in der laufenden Woche) und Ohne Datum. Ein Wochentag öffnet die Tagesansicht.
   - „erledigt von geplant“: erledigte und offene Aufgaben mit Fälligkeit im Zeitraum (nur Quellen mit Erledigt-Feld zählen
     als erledigt). Wann etwas abgehakt wurde, ist nicht bekannt; gezählt wird nach Fälligkeit.
3. [FEST] **Verschieben** (`rescheduleTask`) ist ein gewöhnliches `record.update` des Fälligkeitsfelds (Journal, Sync,
   Rückgängig). Ein Datum bleibt ein Datum; ein Zeitpunkt behält seine lokale Uhrzeit, ohne bisherigen Wert 9 Uhr. `null`
   entfernt das Datum. Nur in Aufgabenquellen (`tasks.no_source`), ungültige Tage: `tasks.date`.
4. [EMPFEHLUNG] **Fokus des Tages:** bis zu drei Einträge je Tag (`planning.focus_max`), auch aus Kalenderquellen. Gespeichert
   als Workspace-Einstellung `planning.focus` (pro Gerät, in der Sicherung enthalten, nicht synchronisiert), Tage älter als
   14 Tage fallen weg. Gelöschte Einträge verschwinden aus dem Fokus; erledigte bleiben durchgestrichen stehen.
   - [ANNAHME] Der Fokus ist eine persönliche Tagesnotiz, keine Fachangabe; deshalb kein Feld in den Tabellen und kein Journal.
5. [FEST] Zeitraum: gültiger Tag als Beginn, 1 oder 7 Tage (`planning.range`). Wochen beginnen am Montag.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Fokus als Feld in den Aufgabentabellen | ändert jede Quelle, braucht Studio-Änderungen und gilt nicht für Termine |
| Fokus als Fachdaten mit Journal und Sync | sinnvoll, sobald Einstellungen synchronisiert werden (ADR-0082, offene Punkte) – dann nachziehen |
| Verschieben per Ziehen im Wochenraster | auf dem iPhone unhandlich; Datumsfeld und „Morgen“ reichen für den ersten Schritt |
| „Diese Woche abgehakt“ statt „erledigt von geplant“ | braucht den Zeitpunkt des Abhakens; die Abfrage kennt nur Felder, nicht die Systemspalte „geändert“ |

## Folgen

- Positiv: Ein Ort für Tag und Woche aus allen Apps; Einplanen und Verschieben mit einem Klick, alles rückgängig machbar.
- Negativ: Der Fokus geht auf andere Geräte nicht mit. Die Woche liest Aufgaben und Kalender je Aufruf neu (Grenzen wie dort).
- [OFFEN] Jahresplanung (Ziele, Quartale), Wochenrückblick mit Notiz, Wiederholungen, Ziehen im Wochenraster, Sync des Fokus.

## Prüfung

- `packages/app-service/test/planning.test.ts`: Wochenbeginn, Verschieben mit Uhrzeit, Fokus lesen und kürzen, Woche mit Terminen
  ohne Doppel, Überfälligem, ohne Datum und erledigt/geplant, Verschieben mit Rückgängig, Fokus mit Erledigt-Status.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0096“: Fokus per Stern, Einplanen und „Morgen“ mit Rückgängig, Woche, Tag öffnen.
