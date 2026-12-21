# EVENTFLOW in CUONG OS – Experiment

Entscheidung: [ADR-0101](../adr/0101-eventflow-experiment.md). Branch: `claude/eventflow-experiment`. Grundlage sind der EVENTFLOW-Bauplan und das Entwickler-Kit des Anwenders. Das Kit liegt **nicht** im Repository; übernommen ist nur der Referenzfall `DEMO_WEDDING.json` als Test-Fixture.

Arbeitsvereinbarung aus dem Kit, eingehalten:

- nur synthetische Personen;
- keine Veröffentlichung nach außen und kein Kontakt zu echten Teilnehmern;
- erwartete Ergebnisse werden dem Planer nie vorgegeben, sie stehen nur in den Tests;
- nicht geprüftes Verhalten ist unten offengelegt.

## Bedienung

1. Neue App aus der Vorlage **„Eventflow (Experiment)“** anlegen. Die App öffnet im Reiter **Leitstand**.
2. **Beispiel Hochzeit laden**. Es legt an:
   - eine Veranstaltung für heute, Europe/Berlin, Ende 21:15;
   - eine simulierte Uhr auf 16:45;
   - sechs Mitwirkende und sieben Programmpunkte;
   - Revision 1 als Basisplan.

   Die Porträts laufen bereits seit 16:00.
3. **Meldungen** über die Knöpfe am Programmpunkt:
   - Start (erst wenn die Vorgänger erledigt sind und höchstens 30 Min. vor Beginn);
   - +5, +15 oder +30 Min.;
   - Rest melden;
   - Fertig, Anhalten, Fortsetzen, Absagen (mit Bestätigung).

   Jede Meldung erhöht den Faktenstand. Ältere Vorschläge gelten damit als veraltet.
4. **Programmpunkt anfragen**, z. B. eine weitere Rede. Die Anfrage bleibt „Angefragt“, bis eine Freigabe sie aufnimmt.
5. **Vorschlag berechnen.** Das Ergebnis zeigt:
   - Vorher und Nachher je Punkt mit Grund;
   - den Puffer vor festen Punkten;
   - Zustimmungen, falls ein Punkt entfällt oder gekürzt wird;
   - bis zu 3 Alternativen.

   Lässt sich kein Plan finden, erscheint ein **Blocker** mit der Kette der Gründe, und es gibt keinen Knopf „Freigeben“.
6. **Freigeben.** Das schreibt in einer Transaktion: Programmpunkte, Revision, Anweisungen je Empfänger.
   Oder **Zur Freigabe ablegen**: Der Vorschlag wird als Datensatz in „Vorschläge“ gespeichert und erscheint auf jedem verbundenen Gerät unter **Abgelegte Vorschläge**. Dort zeigt er seine Änderungen, fragt die nötigen Zustimmungen ab und lässt sich freigeben oder verwerfen.
7. Ansicht **Mitwirkende**:
   - „Ich bin …“ wählen;
   - aktuelle und nächste Aufgabe mit großen Knöpfen;
   - eigene Anweisungen **bestätigen**.
8. **Interaktiv** (Plan):
   - Uhr im Probelauf vorstellen (+1, +5, +15), **▶ Abspielen** (1 Minute je 2 Sekunden) oder zurück zur echten Uhr;
   - Countdowns an jedem Punkt („noch 30 Min.“, „in 15 Min.“, „überfällig seit 5 Min.“);
   - Balken in der Zeitleiste antippen → Details mit Aktionen;
   - offene Punkte nach rechts ziehen, mit Pfeiltasten verschieben oder in den Details +5/+15 wählen → Wunsch „nicht vor“; der Vorschlag rechnet sofort. Wünsche gelten nur für diesen Vorschlag und werden mit „Verwerfen“ gelöscht.
   - Das Lagebild aktualisiert sich alle 10 s von selbst, wenn ein anderes Gerät oder ein anderer Tab etwas geändert hat (nicht während einer Eingabe).
9. Ansicht **Live**: dunkler Leitstand mit „Läuft“ und „Als Nächstes“; die Meldungen funktionieren dort wie in „Plan“.

## Abbildung Bauplan → Stack

| Bauplan | Umsetzung | Datei |
| --- | --- | --- |
| Auftragszustände PLANNED/READY/ACTIVE/DONE/HOLD/CANCELLED | `OrderState`. READY wird berechnet (`isReady`) und nicht gespeichert. Dazu kommt „requested“ für Anfragen. | `packages/event-engine/src/orders.ts` |
| CP-SAT mit harten Regeln und Rangfolge | Verzweigen und Beschränken. Rangfolge: entfallen, gekürzte Minuten, verschobene Punkte, Summe der Verschiebung, Ende. Budget 2 s, Knotenlimit. | `packages/event-engine/src/scheduler.ts` |
| Nachweis der Unlösbarkeit | Feste Zeiten einzeln lockern und den frühesten Beginn bestimmen → `fixed_late` mit Kette; danach Frist oder Kapazität | `scheduler.ts` (`explainInfeasible`) |
| Unabhängige Prüfung | `validatePlan`, ohne Code des Planers | `packages/event-engine/src/validate.ts` |
| Vorher/Nachher, Puffer, Anweisungen | `comparePlan`, `instructionsFor` | `packages/event-engine/src/explain.ts` |
| Tabellen | Veranstaltung, Ressourcen, Programm, Revisionen, Anweisungen, Wege | `packages/studio-core/test/templates/eventflow.ts` → `schema/templates/eventflow.forgetemplate.json` |
| API | `eventflow`, `eventflowAct`, `eventflowRequest`, `eventflowPropose`, `eventflowApprove`, `eventflowAcknowledge`, `eventflowDemo` | `packages/app-service/src/service.ts`, Zuordnung in `eventflow.ts` |
| Outbox/Inbox, Idempotenz | Journal und `clientOpId`; eine wiederholte Meldung zählt einmal (T03) | `service.ts` (`eventflowWrite`) |
| Optimistische Sperre | Revision und Faktenstand der Veranstaltung; die Freigabe prüft beide in derselben Transaktion (T04) | `service.ts` (`eventflowApprove`) |
| Frontend | Reiter „Leitstand“ mit den Modi Plan, Live und Mitwirkende | `apps/forge-web/src/ui/eventflow.ts` |

## Tests

- **Planer** (`packages/event-engine/test`):
  - T01: Basisplan und Referenzfall mit den erwarteten Zeiten (Abendessen 18:00 fest, Spiel 19:55, Puffer vor dem Tanz 5 Min.);
  - T02: 5 Min. Übergang → unlösbar, frühestens 18:05;
  - T06: Zyklus, Mitternacht, Zeitumstellung, Entfallen, Kürzen, Budget;
  - Leistung: 50 Punkte und 15 Ressourcen.
- **Dienst** (`packages/app-service/test/eventflow.test.ts`):
  - Beispiel laden;
  - T01 von der Meldung bis zur Freigabe;
  - T03: Wiederholung einer Meldung und einer Freigabe;
  - T04: veralteter Stand;
  - T02: Übergang am Datensatz;
  - Wege: Wegzeit verschiebt die Rede (Grund „Weg“), fehlender Weg ist ein Konflikt;
  - gespeicherte Vorschläge: ablegen, auf einem anderen Gerät freigeben, „Ersetzt“ durch einen neueren, gesperrt bei neuer Meldung, neuer Revision oder Ablauf, verwerfen;
  - Plan-JSON mit fremden Feldern oder falschen Typen ergibt „unlesbar“;
  - Wächter für Start, Absagen und Beispiel.
- **E2E** (`tests/e2e/forge-web.e2e.mjs`, 390 px, hell und dunkel): die Vorführung von Anfang bis Ende, dazu:
  - Vorschlag ablegen und über die Karte „Abgelegte Vorschläge“ freigeben;
  - Bestätigen einer Anweisung;
  - Bedienziele ≥ 24 px;
  - Blocker „Abendessen frühestens 18:55“;
  - kein horizontales Scrollen.

## Abweichungen und Einschränkungen

- [OFFEN] **Keine Rollensicherheit.** Koordination, Mitwirkende und Beobachter sind nur Ansichten. Wer die App öffnet, darf alles.
- [FEST] **Gespeicherte Vorschläge** stehen in der Tabelle „Vorschläge“ (Status Offen, Freigegeben, Verworfen, Ersetzt). Ein neuer Vorschlag setzt ältere offene auf „Ersetzt“. Die Freigabe läuft durch dieselbe Prüfung wie eine direkte Freigabe: Revision, Faktenstand und Plan gegen die aktuellen Daten.
- [FEST] Das Plan-Feld ist JSON. Es wird nur mit `JSON.parse` gelesen und auf seine Form geprüft, nie ausgeführt; alles andere gilt als „unlesbar“.
- [ANNAHME] **Gültigkeit** eines gespeicherten Vorschlags: 10 Min. nach dem Ablegen (Leitstand-Uhr, auch simuliert) oder bis zum nächsten betroffenen Beginn, je nachdem, was früher ist. Ein Vorschlag, der nur in der Oberfläche lebt, läuft weiter nach 120 s ab.
- [ANNAHME] **Aktualisieren** fragt den lokalen Worker alle 10 s ab (kein Push-Kanal vom Worker zur Oberfläche); neu gezeichnet wird nur bei Änderung.
- [OFFEN] **Eskalation** heißt nur: eine Warnung im Lagebild, wenn eine Anweisung 2 Min. nach der Freigabe oder bis zum neuen Beginn nicht bestätigt ist. Es gibt keine Push-Nachricht und keinen Anruf.
- [ANNAHME] **Startfenster 30 Min.** vor dem veröffentlichten Beginn. Der Bauplan nennt keinen Wert.
- [ANNAHME] **Leistung.** Bei 50 Punkten und 15 Ressourcen endet die Suche meist am Zeitbudget mit „zulässig“, ohne Beweis des Optimums. CP-SAT wäre hier stärker; der Ersatz ohne Abhängigkeit ist bewusst gewählt.
- [ANNAHME] **Symmetrie.** Gleiche Punkte mit gleichen Ressourcen werden nicht zusammengefasst. Die Alternativen können sich deshalb nur in der Reihenfolge solcher Punkte unterscheiden.
- [FEST] **Wegzeiten zwischen Orten** stehen in der Tabelle „Wege“ (von, nach, Minuten) und gelten in beide Richtungen. Orte werden ohne Unterschied von Groß- und Kleinschreibung und Leerraum am Rand verglichen. Haben zwei Punkte derselben Person verschiedene Orte und gibt es keinen Weg, ist das ein Konflikt.
- [OFFEN] **Basisplan.** „Basisbeginn“ wird beim Beispiel gesetzt und ab dann nicht mehr verändert. Ein Sperren ab „Live“ erzwingt die Datenbank nicht.
- Nicht geprüft:
  - mehrere Geräte gleichzeitig über den Sync (Konflikte im Faktenstand löst der Sync nach „letzter gewinnt“ je Feld);
  - Veranstaltungen über zwei Kalendertage hinaus;
  - Bildschirmleser in der Zeitleiste.

## Nächste Schritte, falls das Experiment weitergeht

1. Echte Rollen erst mit einem Rechtekonzept (nach 1.0, ADR-0099).

Erledigt: gespeicherte Vorschläge (ablegen auf einem Gerät, freigeben auf einem anderen); Tabelle „Wege“ mit Übergabe an den Planer; Feld „Ort“ im Anfrageformular (Vorschläge aus den bekannten Orten).
