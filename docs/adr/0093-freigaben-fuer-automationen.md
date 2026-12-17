# ADR-0093: Freigaben für Automationen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung, Ablage), [FEST] (nichts wirkt ohne Bestätigung, Ausführung mit aktuellen Werten)
- **Datum:** 2026-12-17
- **Umkehrkosten:** gering (eine optionale Eigenschaft im Schema, drei Dienstmethoden, ein Abschnitt unter „Hinweise“)
- **Baut auf:** ADR-0051 (Automationen), ADR-0071 (Hinweise), ADR-0092 (Probelauf), ADR-0082 (Synchronisation: zeitgesteuerte
  Automationen auf einem Gerät), Roadmap 2027, Etappe 1.2 („Automationen mit Bedingungen, Vorschau, Freigaben und Protokoll“).

## Kontext

Manche Automationen sollen nicht ungefragt wirken: ein Webhook an ein fremdes System, das Anlegen von Folgeeinträgen, ein
nächtlicher Lauf, der viele Einträge umstellt. Der Probelauf (ADR-0092) zeigt die Wirkung vorab, aber nur auf Knopfdruck im Studio.
Gebraucht wird ein Halt im echten Betrieb: Die Automation erkennt den Anlass, ausgeführt wird erst nach Bestätigung.

## Entscheidung

1. [FEST] **Eigenschaft `approval: true`** an der Automation (normatives Schema, Standard aus). Im Studio: Häkchen
   „Vor dem Ausführen bestätigen (Freigabe)“; die Liste zeigt „mit Freigabe“.
2. [FEST] **Statt auszuführen entsteht ein wartender Lauf** (`AutomationApproval`: Automation, Auslöser, Tabelle, Einträge, Zeit).
   - Angelegt/geändert: ein Lauf je Eintrag; wird derselbe Eintrag erneut ausgelöst, bleibt es bei dem einen wartenden Lauf.
   - Zeitgesteuert und „Datum erreicht“: ein Lauf mit allen passenden Einträgen (höchstens 500); ein neuer ersetzt den wartenden
     derselben Automation.
   - „Jetzt ausführen“ im Studio ist selbst die Bestätigung und wirkt sofort.
   - Höchstens 100 wartende Läufe; darüber fallen die ältesten weg und stehen als „Freigabe verfallen“ im Protokoll.
   - Gespeichert wie Hinweise und Protokoll in den Einstellungen des Arbeitsbereichs: keine Datenänderung, kein Journal,
     nicht synchronisiert.
3. [FEST] **Freigeben** (`approveAutomation`) nimmt den Lauf zuerst aus der Liste (kein doppelter Lauf bei Doppelklick) und führt
   dann die **veröffentlichte** Automation mit den **aktuellen** Einträgen aus: Einträge, die es nicht mehr gibt oder auf die die
   Bedingung nicht mehr zutrifft, entfallen. Ist die Automation entfernt oder ausgeschaltet, läuft nichts
   (`automation.approval_stale`). Das Protokoll vermerkt „Freigegeben: …“ mit Rückgängig wie jeder Lauf.
4. [FEST] **Verwerfen** (`rejectAutomation`) führt nichts aus; das Protokoll vermerkt „Verworfen – nicht ausgeführt“.
   Ein Lauf, der nicht mehr wartet, wird abgelehnt (`automation.approval_missing`).
5. [EMPFEHLUNG] **Ort:** oben im Dialog „Hinweise“ (Glocke in der Kopfzeile) mit „Freigeben“ und „Verwerfen“; die Zahl an der
   Glocke zählt wartende Läufe mit, neue meldet ein Toast. Freigeben und Verwerfen darf, wer Automationen gestalten darf (Designer).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Freigabe je Aktion (z. B. nur Webhooks) | feiner, aber schwerer zu verstehen; ein Lauf soll ganz oder gar nicht wirken |
| Werte beim Auslösen einfrieren und später so schreiben | überschreibt zwischenzeitliche Änderungen; Bedingung und Werte gelten zum Zeitpunkt der Freigabe |
| Eigene Seite „Freigaben“ | ein weiterer Ort; die Glocke ist bereits die Stelle für Meldungen aus Automationen |
| Freigaben über die Agenten-Vorschläge (ADR-0060) | dort geht es um Änderungen von außen mit festen Werten; hier um Läufe eigener Regeln |

## Folgen

- Positiv: Kritische Automationen laufen nur mit Bestätigung; der Anlass wird trotzdem nicht verpasst.
- Negativ: Wartende Läufe liegen nur auf dem Gerät, auf dem sie entstanden; mit Synchronisation entstehen Läufe aus
  „angelegt/geändert“ auf dem Gerät der Änderung, zeitgesteuerte auf dem dafür bestimmten Gerät.
- [OFFEN] Freigabe durch andere Rollen, Ablaufdatum für wartende Läufe, Probelauf direkt aus dem wartenden Lauf,
  Freigaben auf anderen Geräten (Synchronisation der Liste).

## Prüfung

- `packages/app-service/test/automation-approval.test.ts`:
  - geändert: Lauf wartet, einmal je Eintrag, nur Designer, Freigeben führt mit aktuellen Werten aus (Felder, neuer Eintrag, Webhook);
  - Verwerfen ohne Wirkung, Bedingung trifft nicht mehr zu, `automation.approval_missing`;
  - zeitgesteuert: ein Lauf mit allen passenden Einträgen, „Jetzt ausführen“ wirkt sofort.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0093“: Häkchen im Studio, Anlegen ohne Wirkung, Freigeben unter „Hinweise“,
  Protokoll und Wert danach.
