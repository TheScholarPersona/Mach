# ADR-0078: KI-Entwurf für App-Definitionen über ein vereinfachtes Rohformat

- **Status:** Akzeptiert
- **Kategorie:** [FEST] (Rohformat, IDs nur von CUONG OS, Prüfung, nur Ergänzen im Studio) / [EMPFEHLUNG] (Oberfläche, Rundenzahl)
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (reine Ergänzung in studio-core und Oberfläche; Definitionsformat unverändert)
- **Setzt um:** ADR-0018 (KI als optionaler Adapter für Entwürfe), nutzt ADR-0076 (lokale KI)

## Kontext

ADR-0018 legt fest, dass die KI nur Definitionsentwürfe liefert, die dieselbe Prüfung und denselben Migrationsplan durchlaufen
wie Studio-Änderungen. Umgesetzt war bisher nichts (`AIPort` ohne Implementierung). Das volle Format `forge.app` v1 (Schema
28 KB, IDs mit Präfix, Querverweise über IDs, Formeln als AST) ist für Sprachmodelle – besonders kleine lokale – fehleranfällig:
Die meisten Fehler entstehen bei IDs, Verweisen und Pflichtangaben, nicht bei der fachlichen Struktur.

## Entscheidung

1. [FEST] **Rohformat statt Vollformat.** Die KI liefert ein vereinfachtes JSON (`AiRawDraft` in
   `packages/studio-core/src/ai-draft.ts`): App-Name, Tabellen mit Feldern (Bezeichnung, Typ, Auswahloptionen, Zieltabelle,
   Formeltext mit `[Feldname]`), Ansichten, einfache Automationen und Dashboards. Alles wird über **Namen** angesprochen.
2. [FEST] **Normalisierer über die Studio-Bausteine.** `buildAiDraft` setzt den Rohentwurf mit den vorhandenen, getesteten
   Operationen um (`addTable`, `addField`, `addReferenceField`, `addFormulaField`, `addView`, `addAutomation`, `addDashboard`,
   `addWidget`). IDs vergibt immer CUONG OS (Regel 5). Was sich nicht umsetzen lässt, wird mit Ortsangabe (`tables[1].fields[3]`)
   übersprungen; die fertige Definition wird mit `validateDefinition` und der Formelprüfung geprüft. Häufige Typnamen kleiner
   Modelle (`number`, `select`, `money` …) werden abgebildet.
3. [FEST] **Korrekturschleife.** `runAiDraft` schickt übersprungene Teile und Prüffehler als Korrekturauftrag (ursprünglicher
   Auftrag, letzte Antwort, Problemliste) zurück, höchstens drei Runden. Danach bleibt der beste Teilentwurf mit Problemliste.
4. [FEST] **Zwei Wege, ein Prüfweg.** „Mit lokaler KI entwerfen“ (ADR-0076, Korrekturschleife automatisch) oder „Auftrag
   kopieren“ und die Antwort einer beliebigen KI einfügen (Korrekturauftrag ebenfalls kopierbar). Beide enden in derselben
   Umsetzung und Vorschau. Für den zweiten Weg braucht es weder Schlüssel noch Netz-Freigabe.
5. [FEST] **Kontext ohne Daten.** Der Auftrag enthält das Format mit Beispiel, eine Kurzreferenz aller Studio-Feldtypen
   (ein Test sichert, dass keiner fehlt), die Regeln und – für neue Apps – eine passende eingebaute Vorlage im Rohformat
   (einfache Wortübereinstimmung). Im Studio enthält er die bestehende App im Rohformat. Fachdaten werden nie gesendet.
6. [FEST] **Studio: nur ergänzen.** Mit bestehender App werden Tabellen, Felder, Ansichten, Automationen und Dashboards mit
   gleichem Namen als „vorhanden“ übernommen und nicht verändert; gelöscht wird nichts. Das Ergebnis wird ein normaler
   Entwurf, der wie jede Studio-Änderung über Migrationsplan und Veröffentlichen geht.
7. [FEST] **Vorschau und Bestätigung.** Vor dem Anlegen zeigt der Dialog, was entsteht und was übersprungen wurde. Webhooks
   (Daten verlassen das Gerät) und Automationen, die Einträge anlegen, müssen einzeln bestätigt werden. Neue Apps werden mit
   Herkunft `ai` gespeichert (`createAiApp` → `installApp(def, 'ai')`).
8. [EMPFEHLUNG] Einstieg im Nexus („Neue App mit KI“) und im Studio („Mit KI ergänzen …“).
9. [FEST] **Rundlauf als Test.** `toAiRawDraft` stellt Definitionen im Rohformat dar; jede eingebaute Vorlage muss sich ins
   Rohformat und zurück in eine gültige Definition gleicher Struktur übertragen lassen. Damit bleibt das Rohformat ausdrucksstark
   genug für alles, was die Vorlagen zeigen.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| KI schreibt das volle Format | häufige Fehler bei IDs und Verweisen; IDs aus Text der KI widersprechen Regel 5 |
| Operationsliste schon in Stufe 1 | für neue Apps umständlicher; für Änderungen bestehender Apps vorgesehen (Stufe 2) |
| `AIPort` als Adapter im Worker | Umsetzung und Prüfung sind rein und laufen in studio-core; der Modellaufruf nutzt den vorhandenen Weg der lokalen KI. `AIPort` bleibt für Cloud-Anbieter offen |
| Strukturierte Ausgabe (`response_format: json_schema`) | nicht bei jedem Server und Modell verfügbar [OFFEN]; der Normalisierer verträgt freie Antworten |

## Folgen

- Positiv: Apps aus einer Beschreibung, ohne dass die KI Plattform-Interna kennen muss; jede Antwort läuft durch dieselben
  Prüfungen wie das Studio.
- Negativ: Das Rohformat kann nicht alles ausdrücken (komplexe Bedingungen, Rechenwerte in Automationen, Formularlayout,
  Dashboard-Filter); das bleibt dem Studio vorbehalten.
- [OFFEN] Ergänzungen aus dem Studio werden als Studio-Entwurf veröffentlicht; die Herkunft `ai` gilt bisher nur für neue Apps.
- [OFFEN] Stufe 2 (bestehende Apps ändern über eine Operationsliste) und Stufe 3 (Probelauf mit Beispieldaten, Bewertungssatz
  für Modelle, Rückfragen).
