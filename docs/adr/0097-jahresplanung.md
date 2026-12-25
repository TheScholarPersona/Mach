# ADR-0097: Jahresplanung mit Zielen nach Quartal

- Status: Akzeptiert
- Datum: 2026-12-18
- Kennzeichnung: [EMPFEHLUNG]
- Ergänzt: ADR-0096 (dort „Jahresplanung offen“)

## Kontext

ADR-0096 hat die Seite „Planung“ für Tag und Woche eingeführt. Etappe 2.0 der Roadmap verlangt zusätzlich einen Jahresblick: Welche Ziele stehen in welchem Quartal an, wie weit sind sie, und wie viel ist je Monat geplant und erledigt? Ziele liegen – wie Aufgaben – in gewöhnlichen Tabellen (Vorlage „Life OS“: Ziele mit Zieltermin, Fortschritt und Status; Führung: Meilensteine).

## Entscheidung

1. [FEST] **Zielquellen** analog zu Aufgabenquellen: `GoalSource {appId, tableId, dateFieldId, progressFieldId?, doneFieldId?}`, höchstens 10, gespeichert als Workspace-Einstellung `planning.goals` (pro Gerät, wie der Fokus). Prüfcodes: `planning.goal_table` (Tabelle fehlt), `planning.goal_date` (kein Datums-/Zeitpunktfeld), `planning.goal_progress` (keine Ganzzahl, Dezimalzahl oder Prozent), `planning.goal_done` (weder Ja/Nein noch Auswahl mit „erreicht“/Erledigt-Wort).
2. [FEST] `goalCandidates()` schlägt Tabellen vor, deren Name nach Zielen aussieht (Ziel, Goal, Meilenstein, OKR, Vorhaben), mit dem ersten Datumsfeld, einem Zahlfeld als Fortschritt und einem Status-Feld.
3. [FEST] **Fortschritt in ganzen Prozent ohne Gleitkomma** (Regel 6): Ganzzahl direkt, Dezimalzahl über die Skala, Prozent als Anteil ×100, jeweils mit `bigint` und begrenzt auf 0–100. Ein erreichtes Ziel ohne Fortschrittsfeld zählt als 100.
4. [FEST] `planYear(year)` liefert Ziele mit Termin im Jahr (sortiert, je mit Quartal), offene Ziele ohne Termin und für jeden Monat „erledigt von geplant“ aus den Aufgabenquellen (je Quelle höchstens 5000 Einträge, sonst `truncated`). Lesend, keine Datenänderung; Zielquellen speichern ist eine Einstellung, kein Datensatz.
5. [FEST] Oberfläche: Planung bekommt den Modus „Jahr“ neben Tag und Woche. Vier Quartale mit je drei Monaten; der laufende Monat und das laufende Quartal sind hervorgehoben. Ein Monat öffnet die Wochenansicht ab seinem Ersten. Der Dialog „Zielquellen wählen“ hakt vorgeschlagene Tabellen vor, solange nichts gewählt ist.

## Folgen

- [EMPFEHLUNG] Jahresplanung braucht keine neue Tabelle und keine Migration; Ziele bleiben normale Datensätze und lassen sich in ihrer App bearbeiten.
- [ANNAHME] 5000 Aufgaben je Quelle und Jahr reichen für persönliche Nutzung; darüber zeigt die Seite einen Hinweis.
- [OFFEN] Zielquellen und Fokus sind nicht synchronisiert (pro Gerät). Ziele mit Unterzielen (Hierarchie über Verweise) und Rückblick am Jahresende sind nicht Teil dieses Schritts.
