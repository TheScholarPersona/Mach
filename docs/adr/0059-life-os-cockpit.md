# ADR-0059: Life-OS-Cockpit neben den Tabellen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (Auswertung und Darstellung; keine Daten- oder Formatänderung)

## Kontext

ADR-0058 lässt die Fachansicht für Life OS offen. Die Regeln des Rahmens (letzte Bewertung je Bereich, Säulen- und Gesamtmittel, unvollständige
Mittelwerte kennzeichnen, Fokusregeln, Review-Rhythmus) lassen sich mit Formeln und Dashboards nicht abbilden.

## Entscheidung

1. [EMPFEHLUNG] **Cockpit als zusätzlicher erster Reiter** in Apps mit `x-cuong-lifeos`, nicht als Ersatz der Oberfläche (anders als das CRM, ADR-0054):
   Tabellen, Ansichten, Formulare und die Scorecard der Vorlage bleiben unverändert nutzbar. Startseite der App ist das Cockpit.
2. [FEST] **Auswertung im Dienst** (`lifeOs(appId)`, reine Funktion `lifeOsOverview`): Tabellen und Felder über ihre Schlüssel, Auswahlwerte über ihre
   Bezeichnung. Fehlt etwas (z. B. nach Umbau im Studio), gibt es kein Cockpit, aber eine verständliche Meldung; die Daten bleiben im Tabellenteil.
3. [FEST] **Regeln:** Zufriedenheit je Bereich = **letzte** Bewertung; Säule = Mittel ihrer bewerteten Bereiche, gesamt = Mittel aller bewerteten;
   unbewertete Bereiche bleiben „unbewertet“, Mittelwerte aus weniger Bereichen tragen „unvollständig: n von m“. Mittelwerte als ganzzahlige Zehntel
   (keine Gleitkommazahl). Bewertung fällig nach 31 Tagen. Zufriedenheit, Zielfortschritt und Gewohnheitstreue bleiben getrennt.
4. [EMPFEHLUNG] **Fokus** warnt bei mehr als drei aktiven Jahres-Prioritäten und mehr als drei unterstützenden Gewohnheiten je Priorität.
   **Heute:** wichtige, heute fällige und überfällige Aufgaben („Erledigt“), Gewohnheiten des laufenden Zeitraums („Abhaken“) mit Treue
   (täglich: 28 Tage, wöchentlich: 4 Wochen, monatlich: 3 Monate). **Review-Rhythmus:** fällig nach 1/7/31/92/366 Tagen; „Review starten“ öffnet ein
   vorbelegtes Formular. **Hinweise:** unbewertete Bereiche, Prioritäten ohne Vision, aktive Visionen ohne Ziel, schwache Bereiche ohne Priorität,
   unterstützende Gewohnheiten ohne aktive Priorität – ohne KI, als Frage formuliert.
5. [FEST] Jede Aktion im Cockpit ist ein normaler Command mit Rückgängig (Abhaken legt einen Eintrag in der Abhakliste an, Erledigt setzt das Feld).

## Folgen

- [OFFEN] KI-gestützte Reflexion, Mustererkennung und Vorschläge folgen in 1.0 (ADR-0018) und bauen auf derselben Auswertung auf.
