# ADR-0058: Life OS als Vorlage, danach als Fachansicht

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (Vorlage; installierte Apps gehören dem Anwender)

## Kontext

Der Anwender möchte seinen Rahmen „Life OS — Unified Life Design Framework“ als App abbilden (`docs/produkt/life-os.md`). Entscheidungen des Anwenders:
erst Vorlage, dann eigene Fachansicht; n:m-Verknüpfungen vorziehen (ADR-0057); Fokusregeln nur warnen; KI später, Daten KI-tauglich.

## Entscheidung

1. [FEST] **Vorlage „Life OS“** (`schema/templates/lifeos.forgetemplate.json`, erzeugt aus `packages/studio-core/test/templates/lifeos.ts`):
   zwölf Tabellen (Lebensbereiche, Bewertungen, Visionen, Odyssey-Pläne, Journal, Experimente, Ziele, Projekte, Aufgaben, Gewohnheiten, Abhakliste, Reviews),
   die zwölf Lebensbereiche als mitgelieferte Einträge, Ansichten je Ablaufschritt, Formulare (Good-Time- und AEIOU-Abschnitt nur bei Typ „Good Time“),
   Dashboard „Scorecard“ und zwei Automationen („Erledigt am“ setzen bzw. leeren).
2. [FEST] **Eine Quelle je Inhalt:** Mehrere Lebensbereiche bzw. Ziele als n:m; Säule nur am Lebensbereich; keine kopierten Werte.
3. [FEST] **Getrennte Messgrößen:** Zufriedenheit (Bewertungen), Zielfortschritt (Ziel) und Gewohnheitstreue (Abhakliste) sind getrennte Felder bzw. Tabellen.
4. [FEST] **Verlauf statt Überschreiben:** Bewertungen und Reviews sind Einträge je Zeitpunkt; Visionen erhalten den Status „Abgelöst“.
5. [EMPFEHLUNG] **Fokusregeln als Warnung:** Kennzahl „Aktive Jahres-Prioritäten (höchstens 3)“ und die Formel „Fokus: mehr als 3 Gewohnheiten“ am Ziel.
6. [OFFEN] **Schritt 2 – Fachansicht** (Kennzeichen `x-cuong-lifeos` in der Definition, wie `x-cuong-crm`): Heute, Scorecard der zwölf Bereiche mit
   Säulen- und Gesamtzufriedenheit aus der jeweils **letzten** Bewertung (unbewertete Bereiche ausgewiesen, unvollständige Mittelwerte gekennzeichnet),
   Gewohnheitstreue je Zeitraum, Fokus-Warnungen, Review-Rhythmus, Lücken- und Abstimmungsanalyse.

## Folgen

- Bis Schritt 2 zeigt die Scorecard den Ø der Bewertungen der letzten 30 Tage je Bereich – bei monatlicher Bewertung entspricht das meist der letzten.
- Die Vorlage ist mit 12 Einträgen installiert; ohne „mit Beispieleinträgen“ fehlen die Lebensbereiche und müssten selbst angelegt werden.
- Die KI-Schicht folgt in 1.0 (ADR-0018); Änderungen an Visionen oder Zusagen nur nach Bestätigung.
