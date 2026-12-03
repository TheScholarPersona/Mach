# ADR-0033: Project Leadership OS als Vorlage auf der Plattform statt eingebetteter Anwendung

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Ergänzt:** [ADR-0026](0026-app-vorlagen.md) (Vorlagen), [ADR-0024](0024-dashboards-deklarativ.md) (Dashboards), [ADR-0030](0030-wiki-markdown.md) (Markdown/Wiki)
- **Umkehrkosten:** gering

## Kontext

Studio 0.9/3.0 enthält das Fachmodul „Project Leadership OS“ als **eigene, eingebettete HTML-Anwendung** (≈ 485 KB, eigener Speicher in `localStorage`,
eigene Formulare, `innerHTML`-Darstellung). Fachlich umfasst es: Portfolios, Programme, Projekte mit Charter, Baseline, Budget/Forecast;
Meilensteine, Workstreams, Aufgaben („Top 3“); RAID (Risiken, Annahmen, Issues, Abhängigkeiten); Entscheidungen; Stakeholder mit Einfluss/Interesse;
Meetings; Management Attention; Wochenstände; persönliche Notizen; Executive Cockpit; Slide Studio (PowerPoint); Automationen (Node-RED).
Der Anwender hat am 2026-12-01 entschieden, Stufe H (Server/Sync) zurückzustellen und Stufe J umzusetzen.

## Entscheidung

1. [FEST] **Keine eingebettete Fremdanwendung.** Das Fachmodul ist eine **App-Definition mit Beispieldaten** (Vorlage `schema/templates/leadership.forgetemplate.json`)
   und nutzt ausschließlich Plattformfunktionen: Tabellen, Verknüpfungen, Formeln, Ansichten, Formulare, Dashboards, Markdown/Wiki, Zeitstrahl, Mind.
   Damit gelten Journal, Rückgängig, Backup (auch verschlüsselt), Suche und Integritätsprüfung ohne Zusatzaufwand; Anwender können es im Studio anpassen.
2. [EMPFEHLUNG] **Umfang:** 11 Tabellen – Portfolios, Projekte, Meilensteine, Meetings, Aufgaben, RAID, Entscheidungen, Stakeholder, Management Attention, Statusberichte, Notizen –
   mit 13 n:1-Verknüpfungen, 30 Ansichten (u. a. Roadmap, Ampel-Kanban, „Mein Tag – Top 3“, Attention Queue, Decision Log), 5 Formularen und 2 Dashboards
   (Executive Cockpit mit Portfolio-Filter, Finanzen).
   - **RAID in einer Tabelle** mit Typ (statt vier Registern): ein Register, eine Bewertung, Kanban nach Typ.
   - **Formeln:** Budgetabweichung (Forecast − Baseline-Budget), Terminverzug in Tagen (Zieltermin − Baseline), Risikowert (Wahrscheinlichkeit × Auswirkung) mit Einstufung,
     Stakeholder-Strategie aus der Einfluss/Interesse-Matrix, „Überfällig“, Summen und Anzahlen je Portfolio/Projekt.
3. [EMPFEHLUNG] **Bewusst nicht übernommen** (jeweils [OFFEN], bei Bedarf eigene Stufe):
   Programme und Workstreams (Felder genügen vorerst), Vorgänger-Aufgaben (Verknüpfung auf dieselbe Tabelle ist in der Formelsprache noch mehrdeutig),
   Slide Studio/PowerPoint-Export, Dokumentlinks als eigene Tabelle (URL-Felder/Dateien genügen), Automation Registry (gehört zu Stufe H/Node-RED),
   KI-Übergabe (Stufe I), Fokus-Timer.
4. [FEST] **Quelle und Datei:** Die Vorlage wird aus einer lesbaren Quelle erzeugt (`packages/studio-core/test/templates/leadership.ts`, Formeln als Quelltext,
   übersetzt mit demselben Parser wie im Studio). Ein Test prüft, dass die JSON-Datei exakt der Quelle entspricht (`FORGE_WRITE_TEMPLATES=1` schreibt sie neu),
   dass die Definition gültig ist, alle Formeln die Typprüfung bestehen und die Vorlage instanziierbar ist. IDs sind fest (Regel 5).
5. [EMPFEHLUNG] **Plattformverbesserung aus dem Fachmodul:** Anteilsdiagramme zeigen bei einer reinen Ampel-Auswahl (alle Optionen grün/gelb/rot) die Statusfarben
   statt der Kategorie-Palette – sonst erschiene „Rot“ z. B. türkis.

## Folgen

- Fachlogik, die über Formeln hinausgeht (z. B. „höchster Risikowert je Projekt“ = Aggregat über Formelfelder einer anderen Tabelle, bedingte Zählungen wie „offene Risiken je Projekt“),
  ist mit der Formelsprache noch nicht ausdrückbar – [OFFEN]; im Cockpit über gefilterte Dashboard-Widgets gelöst.
- Datums-Kennzahlen relativ zu heute („überfällige Aufgaben“ als Kennzahl) brauchen relative Datumsfilter in Widgets – [OFFEN]; heute als Formelspalte „Überfällig“.
- Die Vorlage vergrößert `forge.html` um ≈ 70 KB.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Studio-HTML einbetten (iframe) | Zweiter Datenspeicher ohne Journal/Backup, `innerHTML`, keine Anpassung im Studio, 485 KB |
| Eigene Seiten im Code (Cockpit, Matrix) | Bindet Fachlogik an die Oberfläche; die Plattform-Bausteine reichen für den Kern |
| Vier RAID-Tabellen wie im Original | Mehr Pflege, keine gemeinsame Bewertung; Typ-Feld deckt die Unterscheidung ab |
