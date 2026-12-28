# Life OS — Unified Life Design Framework in CUONG OS

Ein persönliches Betriebssystem, um ein erfülltes Leben zu gestalten, zu erkunden, zu planen, umzusetzen und laufend zu verbessern.
Angelehnt an *Designing Your Life* (Bill Burnett & Dave Evans), die *Ideal End State Exercise* (Ali Abdaal) und *Vision, Habits & Follow-through* (Alex Heyne).

[FEST] Umsetzung in zwei Schritten (ADR-0058): **Schritt 1** ist die Vorlage „Life OS“ (Neue App → Life OS) mit allen Tabellen, Ansichten,
Formularen, Scorecard und Automationen in der normalen Oberfläche. **Schritt 2** ist das **Cockpit** (ADR-0059), der erste Reiter der App:
Scorecard der zwölf Bereiche aus der jeweils letzten Bewertung, Fokus, Heute (Aufgaben, Gewohnheiten abhaken), Review-Rhythmus und Hinweise.

## 1. Lebensbereiche

Vier Säulen mit je drei Bereichen; sie liegen bei der Installation als Einträge vor (Tabelle „Lebensbereiche“, Feld „Säule“).

| Säule | Leitsatz | Lebensbereiche |
|---|---|---|
| Gesundheit | sich gut fühlen | Körperliche Gesundheit · Mentale Gesundheit · Energie & Erholung |
| Arbeit | Wert schaffen | Karriere & Business · Vermögen & Finanzen · Sinn & Wachstum |
| Spiel | das Leben genießen | Hobbys & Kreativität · Reisen & Abenteuer · Lebensstil & Zuhause |
| Liebe | tief verbunden sein | Liebe & Partnerschaft · Familie · Freunde & Gemeinschaft |

## 2. Kern-Einträge → Tabellen

| Rahmen | Tabelle | Wesentliche Felder | Bezüge |
|---|---|---|---|
| Life Area | Lebensbereiche | Name, Säule, Reihenfolge, Beschreibung | – |
| Assessment | Bewertungen | Datum, Zufriedenheit 0–100, Ist-Zustand, „Was würde 10 Punkte mehr bringen?“ | 1 Lebensbereich |
| Vision | Visionen | Horizont (Ideal End State, Fünfjahres-, Jahresvision), Status (Entwurf/Aktiv/Abgelöst), konkrete Aussagen, Gültig ab, Zieljahr | **mehrere** Lebensbereiche (n:m); übergeordnete Vision (Abstimmung der Horizonte) |
| Odyssey Plan | Odyssey-Pläne | Szenario (Optimiertes/Alternatives/Faszinierendes Leben), die fünf Jahre, Fragen, Ressourcen/Gefallen/Zuversicht/Kohärenz 0–100, Gesamt (Ø), Wirkung | mehrere Lebensbereiche |
| Journal Entry | Journal | Typ (Good Time, Idee, Intuition, Reflexion), Inhalt; bei Good Time: Aktivität, Engagement 0–10, Energie −5…+5, Flow, AEIOU | mehrere Lebensbereiche |
| Experiment | Experimente | Typ (Prototyp-Gespräch, Prototyp-Erfahrung, Karriere-, Lebensstil-Experiment), Status, Risiko, Annahme, Methode, erwartetes/tatsächliches Ergebnis, Erkenntnisse, nächste Schritte | mehrere Lebensbereiche; Odyssey-Plan |
| Goal | Ziele | Erfolgskriterien, Jahres-Priorität, Status, Jahr, Zieltermin, Fortschritt 0–100 | Vision; mehrere Lebensbereiche |
| Project | Projekte | Status, Start, Ende, Beschreibung | **mehrere** Ziele |
| Task | Aufgaben | Heute wichtig, Fällig am, Erledigt, Erledigt am | Projekt, Ziel oder Lebensbereich |
| Habit | Gewohnheiten + Abhakliste | Art (unterstützend/erhaltend), Häufigkeit, Zielwert, Auslöser, Aktiv; Abhakliste: Datum, Menge | Ziel oder Lebensbereich |
| Review | Reviews | Rhythmus (täglich … jährlich), Zeitraum, Kennzahlen, Reflexion, Verantwortlichkeit, Anpassungen | mehrere Ziele, mehrere Lebensbereiche |

### Zusatz: Affirmationen (ADR-0103)

[FEST] Auf Wunsch ergänzt „Affirmationen einrichten“ im Cockpit zwei Tabellen, auch in schon bestehenden Life-OS-Apps:

| Tabelle | Wesentliche Felder | Bezüge |
|---|---|---|
| Affirmationen | Affirmation, Nummer, Kategorie, Englisch, Vietnamesisch, Aktiv | – |
| Gezogene Karten | Affirmation (Text beim Ziehen), Datum, Art (Tageskarte/Gezogen), Sprache | Karte |

Das Cockpit zeigt die Karte des Tages und die zuletzt gezogenen Karten. Die Karten trägt man selbst ein, oder eine eingebettete
HTML-Seite (ADR-0102) legt sie an. CUONG OS liefert keine Karten mit.

### Zusatz: Mein Tag (ADR-0111)

[FEST] „Mein Tag einrichten“ im Cockpit ergänzt die Tabelle „Tage“ und, falls sie fehlen, die Affirmationen:

| Tabelle | Wesentliche Felder | Bezüge |
|---|---|---|
| Tage | Ziel des Tages, Datum, Vorsatz, Erreicht (Ja/Teilweise/Nein), Rückblick | Ziel („Zahlt ein auf“) |

Die Karte „Mein Tag“ beginnt mit der Affirmation und stellt drei Fragen: Was ist das Ziel des heutigen Tages, was mache ich,
was nehme ich mir vor? Die Aufgaben sind der Fokus der Planung (höchstens drei). Der Abendabschluss zählt als tägliches Review.
„AI Handover …“ übergibt den Tag mit fertigem Auftrag zum Planen oder Auswerten an ein Sprachmodell (ADR-0112).

## 3. Ablauf (Design → Explore → Plan → Act → Reflect)

| Schritt | Wo |
|---|---|
| Design | Bewertungen je Lebensbereich, Visionen (Ideal End State, fünf Jahre, ein Jahr) |
| Explore | Journal (Good Times mit AEIOU), Odyssey-Pläne, Experimente |
| Plan | Ziele (Jahres-Prioritäten), Projekte |
| Act | Aufgaben (Ansicht „Heute“), Gewohnheiten mit Abhakliste |
| Reflect | Reviews, Scorecard |

## 4. Fokusregeln

- Alle zwölf Lebensbereiche bleiben sichtbar (Scorecard, Ansicht „Nach Säule“).
- [FEST] Fokusregeln **warnen**, sie sperren nicht (Entscheidung des Anwenders): Die Scorecard zeigt „Aktive Jahres-Prioritäten (höchstens 3)“,
  das Ziel zeigt „Fokus: mehr als 3 Gewohnheiten“, sobald einer Jahres-Priorität mehr als drei Gewohnheiten zugeordnet sind.
- Erhaltende Gewohnheiten zählen nicht zur Priorität.

## 5. Review-Rhythmus

Täglich (Vision, Aufgaben, Gewohnheiten, Journal) · wöchentlich (Scorecard, Fortschritt, Strategie, Verantwortlichkeit) · monatlich (Bewertungen,
Abstimmung) · quartalsweise (Prioritäten, Kurskorrektur) · jährlich (Visionen, Odyssey-Pläne, Jahresziele). Reviews werden mit ihrem Rhythmus erfasst.

## 6. Anwendungslogik

| Regel | Umsetzung |
|---|---|
| Eine Quelle je Inhalt, Verweise statt Kopien | Verknüpfungen; mehrere Lebensbereiche/Ziele als n:m (ADR-0057) |
| Säulen- und Gesamtzufriedenheit aus der jeweils letzten Bewertung, unvollständige kennzeichnen | Cockpit (ADR-0059): „unbewertet“ bzw. „unvollständig: n von m“. Das Dashboard „Scorecard“ zeigt zusätzlich den Ø der letzten 30 Tage und den Verlauf je Monat. |
| Zufriedenheit, Zielfortschritt und Gewohnheitstreue getrennt | drei getrennte Werte: Bewertungen, Fortschritt am Ziel, Abhakliste |
| Verlauf von Bewertungen, Visionen und Reviews erhalten | Bewertungen und Reviews sind eigene Einträge je Zeitpunkt; Visionen werden „abgelöst“ statt überschrieben |
| Dashboards, Scorecards, Lücken und Abstimmung aus vorhandenen Daten | Scorecard-Dashboard; Cockpit mit Fokus-Warnungen und Hinweisen (Lücken, Abstimmung) |

## 7. KI-Schicht

[FEST] Später (Version 1.0, ADR-0018). Die Daten sind so angelegt, dass eine KI sie vollständig lesen kann (Typen, Verweise, Verlauf).
Vorschläge einer KI ändern Visionen oder Zusagen nur nach ausdrücklicher Bestätigung.

## 8. Leitprinzipien

Authentizität vor Erwartungen · Neugier vor Gewissheit · Experimente vor Spekulation · Fokus vor Komplexität ·
Beständigkeit vor Intensität · Stimmigkeit vor Leistung · Fortschritt vor Perfektion.
