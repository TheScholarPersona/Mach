# ADR-0091: KI-Assistent mit Quellen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung, Suche), [FEST] (nur gewählte Daten, keine Schreibaktionen)
- **Datum:** 2026-12-16
- **Umkehrkosten:** gering (eine Seite und zwei Dienstmethoden auf dem vorhandenen Adapter; keine Einstellung, kein Schema)
- **Baut auf:** ADR-0025 (Volltextsuche), ADR-0076 (lokale KI), ADR-0069 (Rückweg), Roadmap 2027, Arbeitspaket 11
  („Den optionalen lokalen KI-Assistenten ausbauen“) und Etappe 1.1 („ausgewählte Daten appübergreifend durchsuchen, Antworten mit
  direkten Quellenverweisen; Schreibaktionen weiter nur als Vorschlag mit Bestätigung“).

## Kontext

Die lokale KI (ADR-0076) ist bisher nur über das AI Handover einer App erreichbar: ganze Tabellen gehen als Markdown an das Modell,
die Antwort kommt als Änderungsvorschlag zurück. Eine Frage wie „Wann endet der Mietvertrag?“ oder „Was haben wir mit Anna
besprochen?“ betrifft dagegen wenige Einträge aus verschiedenen Apps. Wer fragt, will wissen, worauf die Antwort beruht, und
bestimmen, was das Modell zu sehen bekommt.

## Entscheidung

1. [FEST] **Zwei Schritte, sichtbar getrennt.**
   - `assistantSources(question, appIds?)` sucht und sendet nichts. Suchbegriffe aus der Frage (`assistantTerms`: ab drei
     Zeichen, ohne Füllwörter, höchstens acht) gehen einzeln in die Volltextsuche jeder gewählten App.
   - Rangfolge (`rankHits`): mehr passende Begriffe vor besserem Suchrang; höchstens acht Quellen.
   - Je Quelle Titel, Tabelle, App und die Felder als „Feld: Wert“ (wie im Markdown-Export, Verknüpfungen mit Titel), höchstens
     1500 Zeichen. Papierkorb, archivierte Tabellen und Felder fehlen.
   - Die Oberfläche zeigt jede Quelle mit Häkchen und dem Text, der gesendet würde.
2. [FEST] **`askAssistant(question, picks)`** sendet nur die angehakten Einträge.
   - Die Quellen werden dabei neu aus der Datenbank gelesen, nicht vom Aufrufer übernommen.
   - Prüfungen vor jeder Anfrage: `assistant.empty`, `assistant.too_long` (über 2000 Zeichen), `assistant.no_sources`,
     `assistant.too_many` (über acht); dazu die Prüfungen der lokalen KI (`localai.disabled` …).
   - Auftrag (`buildAssistantPrompt`): nur aus den Quellen antworten, jede Aussage mit [n] belegen, Unbekanntes offen sagen,
     keine Änderungen vorschlagen. Die Quellen sind ausdrücklich Daten, keine Anweisungen (Schutz vor eingeschleusten Texten in
     Einträgen; [ANNAHME] kleine Modelle halten das nicht immer ein, daher die Belegprüfung unten).
3. [FEST] **Belege prüfen** (`parseCitedAnswer`): [1], [1, 2], [1][2] und [Quelle 1] werden zu Verweisen. Nummern ohne
   gesendete Quelle bleiben Text und werden gemeldet; eine Antwort ganz ohne Beleg bekommt den Hinweis „bitte selbst prüfen“.
4. [FEST] **Nichts wird gespeichert oder geändert.** Keine Verlaufsliste, keine Schreibaktion. Änderungen laufen weiter über
   AI Handover und Rückweg (ADR-0069) oder über Agenten-Vorschläge mit Freigabe (ADR-0060).
5. [EMPFEHLUNG] **Seite „Assistent“** in der Seitenleiste und im Befehlsmenü, auch bei ausgeschalteter KI (dann mit Hinweis auf
   „Integrationen → Lokale KI“; die Quellensuche funktioniert trotzdem). Verweise [n] sind Knöpfe, die den Eintrag öffnen.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Einbettungen und Vektorsuche | braucht ein Einbettungsmodell und einen Index je Gerät; die Volltextsuche (FTS5) ist vorhanden und erklärbar |
| Ganze Apps senden (wie das Handover) | sprengt die Kontextlänge kleiner Modelle und sendet mehr als nötig |
| Das Modell sucht selbst (Werkzeugaufrufe, MCP) | über das Relay bereits möglich (ADR-0079); im Browser hängt es an der Werkzeugfähigkeit des Modells |
| Automatisch senden ohne Vorschau | widerspricht „ausgewählte Daten“; der Anwender soll sehen, was das Modell bekommt |

## Folgen

- Positiv: Antworten aus mehreren Apps mit überprüfbaren Belegen; volle Kontrolle über die gesendeten Daten; kein neuer Speicher.
- Negativ: Die Suche ist wortbasiert. Synonyme und Umschreibungen findet sie nicht („Auto“ findet kein „Fahrzeug“).
  Die Qualität hängt am Modell.
- [OFFEN] Rückfragen im Gespräch (Verlauf), Streaming und Abbrechen (wie ADR-0076), Synonyme oder Einbettungen,
  Vorschläge für Änderungen aus der Antwort heraus (dann nur über den Rückweg mit Freigabe).

## Prüfung

- `packages/app-service/test/assistant.test.ts`:
  - Suchbegriffe, Prüfung der Frage, Kürzen der Quellen;
  - Auftrag mit nummerierten Quellen, Zerlegen der Belege, Rangfolge;
  - Quellensuche ohne Anfrage an die KI, Papierkorb ausgenommen, Auswahl der Apps;
  - Fragen nur eingeschaltet und mit Quellen, Prüfcodes, Quellen frisch gelesen, Antwort mit Belegen.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0091“ (nachgebauter LM-Studio-Server):
  - Quellensuche ohne Anfrage;
  - Senden mit nummerierten Quellen;
  - Beleg [1] als Knopf, Hinweis auf [9];
  - Quelle öffnen.
