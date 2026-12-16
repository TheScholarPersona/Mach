# ADR-0092: Probelauf für Automationen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung, Stichprobe), [FEST] (nichts schreiben, nichts senden)
- **Datum:** 2026-12-16
- **Umkehrkosten:** gering (eine Dienstmethode und ein Dialog; kein Schema, keine Einstellung, keine Migration)
- **Baut auf:** ADR-0051 (Automationen), ADR-0071 (Datum erreicht, Rechenwerte, Hinweise), ADR-0046 (Netz-Freigaben),
  Roadmap 2027, Etappe 1.2 („Automationen mit Bedingungen, Vorschau, Freigaben und Protokoll“).

## Kontext

Automationen ändern Daten ohne Rückfrage: zeitgesteuert viele Einträge auf einmal, bei „angelegt/geändert“ jeden passenden
Eintrag. Bisher sieht man die Wirkung erst nach dem Veröffentlichen, im Protokoll – und muss sie dann rückgängig machen.
Wer eine Bedingung oder eine Formel ändert, will vorher wissen: Welche Einträge trifft das, und was steht danach drin?

## Entscheidung

1. [FEST] **`previewAutomation(appId, automation)`** im Sitzungsdienst, nur für Designer.
   - Geprüft wird die übergebene Automation, also auch der Entwurf, gegen die **veröffentlichte** Definition
     (`automationProblems`). Verweist der Entwurf auf neue Felder oder Tabellen oder ist er statisch ungültig, kommt
     `automation.preview_invalid` mit der Meldung der Prüfung und dem Hinweis „erst veröffentlichen“.
2. [EMPFEHLUNG] **Welche Einträge** (je Auslöser so, wie ein echter Lauf sie fände):
   - zeitgesteuert: alle Einträge, die die Bedingung jetzt erfüllen (wie `runScheduled`, höchstens 500);
   - „Datum erreicht“: die Einträge, deren Datum plus Versatz heute erreicht ist;
   - angelegt/geändert: eine Stichprobe – die letzten 20 Einträge der Tabelle, davon die mit erfüllter Bedingung.
     [ANNAHME] Die letzten Einträge sind die, an die man beim Gestalten denkt; einen Eintrag gezielt wählen ist [OFFEN].
3. [FEST] **Was je Eintrag gezeigt wird** (höchstens 20 Einträge, `truncated` sagt, ob es mehr sind):
   - Felder setzen: Feld, Wert vorher → nachher als Anzeigetext (Auswahl mit Bezeichnung, Verknüpfung mit Titel),
     unveränderte als „bleibt“;
   - Eintrag anlegen: Zieltabelle und Werte einschließlich Vorgaben;
   - Webhook: Adresse und ob sie nach den Netzfreigaben erlaubt wäre;
   - Hinweis: der Text;
   - die erste Meldung, an der der echte Lauf für diesen Eintrag scheitern würde (`validateValues`, z. B. ein Pflichtfeld,
     das aus einem leeren Feld befüllt würde).
   Werte entstehen mit denselben Funktionen wie im echten Lauf (`resolveAssignments`, `withDefaults`).
4. [FEST] **Nichts wird geändert:** keine Transaktion, kein Journal, kein Protokolleintrag, kein Hinweis, kein Webhook.
5. [EMPFEHLUNG] **Studio:** „Probelauf“ in jeder Zeile der Automationen-Liste öffnet einen Dialog mit der Einleitung je Art,
   den Einträgen und Wirkungen, Problemen in Rot und dem Satz „Probelauf – nichts wurde geändert, kein Webhook gesendet.“

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Echter Lauf in einer Transaktion mit Rollback | Webhooks und Hinweise lassen sich nicht zurückrollen; der Rollback-Pfad müsste jede Nebenwirkung kennen |
| Testmodus mit Kopie der Datenbank | teuer bei großen Apps und für die Frage „was würde passieren“ unnötig |
| Nur zählen („trifft 12 Einträge“) | sagt nicht, welche Werte entstehen; gerade bei Formeln ist das die eigentliche Frage |

## Folgen

- Positiv: Bedingungen und Formeln lassen sich vor dem Veröffentlichen prüfen; der Weg über „Rückgängig“ wird seltener nötig.
- Negativ: Bei angelegt/geändert ist es eine Stichprobe; spätere Einträge können sich anders verhalten. Formeln mit „heute“
  zeigen den Stand von heute.
- [OFFEN] Probelauf für einen gewählten Eintrag; Probelauf für neue Felder vor dem Veröffentlichen (bräuchte die
  Entwurfsdefinition im Dienst); Freigaben vor dem Ausführen folgen in einer eigenen Entscheidung.

## Prüfung

- `packages/app-service/test/automation-preview.test.ts`:
  - zeitgesteuert: alle passenden Einträge, geplante Werte, Daten und Protokoll unverändert;
  - geändert: Stichprobe, gesetztes Datum, neuer Eintrag mit Verweis, Webhook freigegeben, nichts gesendet;
  - Probleme am Eintrag, `automation.preview_invalid` bei unveröffentlichtem Feld und statisch ungültiger Aktion, nur Designer.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0092“: Dialog mit Eintrag und „bleibt“, kein neuer Lauf im Protokoll.
