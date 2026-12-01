# ADR-0034: Formeln über Formelfelder anderer Tabellen, COUNTIF/SUMIF, relative Datumsfilter

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Ergänzt:** [ADR-0014](0014-formel-engine.md) (Formeln), [ADR-0024](0024-dashboards-deklarativ.md) (Dashboards); schließt die offenen Punkte aus [ADR-0033](0033-project-leadership-os-als-vorlage.md)
- **Umkehrkosten:** gering

## Kontext

Beim Fachmodul „Project Leadership OS“ (Stufe J) fehlten drei Dinge:
(1) Aggregate über Formelfelder einer verknüpften Tabelle, z. B. „höchster Risikowert je Projekt“;
(2) bedingtes Zählen und Summieren, z. B. „offene Risiken je Projekt“;
(3) Filter relativ zu heute, z. B. „überfällige Aufgaben“, die nicht täglich angepasst werden müssen.

## Entscheidung

1. [EMPFEHLUNG] **Formelfelder verknüpfter Tabellen** sind in Lookups (`[Verknüpfung].[Formel]`) und Aggregaten erlaubt.
   Die Data Engine berechnet dafür zuerst die benötigten Formeln der geladenen verknüpften Datensätze (rekursiv, Tiefe ≤ 4).
   Zirkelbezüge über Tabellengrenzen erkennt die Definitionsprüfung bereits (Feld-IDs sind global, Tiefensuche über alle Formeln).
2. [EMPFEHLUNG] **COUNTIF(Liste; Kriterium)** und **SUMIF(Prüfliste; Kriterium; Summenliste)** – deutsch ZÄHLENWENN/SUMMEWENN – mit Kriterien wie in Tabellenkalkulationen:
   Wert (gleich, Text ohne Groß/klein), Text mit Vergleich am Anfang (`"<>Geschlossen"`, `">=6"`, `"<2027-01-01"`), `""` bzw. `"="` (leer), `"<>"` (nicht leer).
   Leere Einträge erfüllen nur Leer-Kriterien und „ungleich“ (wie in Excel); damit teilen `"=x"` und `"<>x"` jede Liste vollständig auf (property-getestet).
   Prüf- und Summenliste müssen über **dieselbe** Verknüpfung kommen (sonst passen die Einträge nicht zueinander) – geprüft im Editor.
3. [FEST] **Relative Datumswerte im Filter:** `{ "rel": "today", "days": n }` (ganze Tage, |n| ≤ 36 500) – nur bei Datumsfeldern und `eq/neq/lt/lte/gt/gte`.
   Gespeichert bleibt die relative Form; aufgelöst wird **vor** der Abfrage in der Anwendungsschicht gegen „heute“
   (Ansichten: Ortszeit des Geräts; Dashboards: Zeitzone der Anzeige wie die Dashboard-Filter, ADR-0024).
   Das normative Schema beschreibt die Form am Filterwert; die Definitionsprüfung lehnt andere Formen und Feldtypen ab.
   Im Studio bietet der Filter-Baukasten bei Datumsfeldern „am Datum“ oder „heute ± Tage“ mit Klartext („heute − 3 Tage“).

## Folgen

- Die Vorlage „Project Leadership OS“ nutzt alle drei: höchster Risikowert, offene/überfällige Aufgaben und offene RAID-Einträge je Projekt, rote Projekte und Budgetabweichung je Portfolio;
  Ansichten „Überfällig“, „Nächste 30 Tage“, „Review fällig“, „Kontakt fällig“; Cockpit-Kennzahlen „Überfällige Aufgaben“ und „Meilensteine in 30 Tagen“.
- Formeln mit `TODAY()` und relative Filter liefern je Tag andere Ergebnisse; Tests setzen dafür die Uhr fest.
- Weiterhin offen [OFFEN]: Sortieren/Filtern nach Formelfeldern, Formelfelder als Dashboard-Kennzahl, relative Werte für Datum-mit-Uhrzeit und Systemfelder („in den letzten 7 Tagen geändert“), mehrere Kriterien (COUNTIFS).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Formelwerte speichern (materialisieren) | Zweite Wahrheit, bei jeder Änderung über Tabellen hinweg nachzuführen (ADR-0014 rechnet beim Lesen) |
| `FILTER([Rel]; Bedingung)` als allgemeiner Ausdruck | Mächtiger, aber neue Sprachkonstrukte (Ausdruck je Datensatz); COUNTIF/SUMIF decken die Fälle ab und sind bekannt |
| Relative Werte als Text (`"@today-7"`) | Verwechselbar mit echten Texten; ein Objekt ist eindeutig und prüfbar |
| Auflösung im SQL-Compiler | Der Compiler kennt „heute“ nicht; die Anwendungsschicht hat Uhr und Zeitzone |
