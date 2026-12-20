# ADR-0101: EVENTFLOW als Experiment – Leitstand für Live-Veranstaltungen im CUONG-OS-Stack

- **Status:** Akzeptiert als Experiment (eigener Branch `claude/eventflow-experiment`; nicht Teil des Versionsplans nach ADR-0099, kein Release)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-20
- **Umkehrkosten:** gering (eigenes Paket, eigene Vorlage, ein Reiter; nichts Bestehendes hängt davon ab)

## Kontext

Der Anwender hat einen Bauplan „EVENTFLOW“ samt Entwickler-Kit eingebracht: ein Leitstand für Live-Veranstaltungen (z. B. Hochzeiten). Aufbau:

- drei Zeitlinien: Basisplan, veröffentlichter Plan, Prognose;
- Rollen Koordination, Mitwirkende, Beobachter;
- ein Planer mit harten Regeln und Rangfolge;
- Freigabe als Transaktion mit Revisionen und Anweisungen.

Der vorgeschlagene Stack ist Next.js, FastAPI, PostgreSQL und OR-Tools CP-SAT. Der Auftrag lautet: als Experiment in CUONG OS bauen und den Stack auf den bestehenden übertragen, wo nötig mit Erweiterungen.

Für CUONG OS gelten feste Vorgaben:

- eine einzelne HTML-Datei ohne externe Ressourcen (ADR-0021);
- ein Kern ohne UI und Browser-APIs;
- jede Datenänderung als Command mit Journal;
- kein Gleitkomma für Geld und Dezimalzahlen;
- Versionsplan 2027: bis 1.0 nur Verlässlichkeit (ADR-0099).

## Entscheidung

1. **[FEST] Experiment auf eigenem Branch.** Es fließt nicht in die Release-Datei des Hauptzweigs, solange der Anwender das nicht entscheidet. Grund: ADR-0099 stellt neue Funktionen bis 1.0 zurück.
2. **[EMPFEHLUNG] Abbildung des Stacks:**

| Bauplan | CUONG OS |
| --- | --- |
| Next.js-Frontend | Reiter „Leitstand“ in forge-web mit drei Modi: Plan, Live, Mitwirkende |
| FastAPI | `SessionService`-Methoden `eventflow*` im Worker (app-service) |
| PostgreSQL | Vorlage „Eventflow (Experiment)“ in SQLite (data-engine); Kennzeichen `x-cuong-eventflow` |
| Outbox, Audit, Idempotenz | Journal und `clientOpId` des bestehenden Command-Pfads |
| Mehrere Geräte | Gerätesync (ADR-0082) als Transport, ohne Zusatzarbeit |
| OR-Tools CP-SAT | neues Paket `@forge/event-engine` in reinem TypeScript: Verzweigen und Beschränken mit derselben lexikografischen Rangfolge, Zeitbudget 2 s, bis zu 3 Alternativen, unabhängiger Prüfer |
| Benachrichtigungen | Anweisungen als Datensätze mit Status Offen, Bestätigt oder Überholt; Eskalation als Warnung im Lagebild |

3. **[FEST] Freigabe in einer Transaktion.** Im Ablauf:
   - Revision und Faktenstand vergleichen; ein abweichender Stand ergibt `eventflow.stale`.
   - Den Plan gegen die Live-Daten erneut prüfen.
   - Zustimmung verlangen, wenn ein Punkt entfällt oder gekürzt wird.
   - Dann schreiben: Programmpunkte, Revision, alte Anweisungen auf „Überholt“, neue Anweisungen.

   Scheitert ein Schritt, wird nichts geschrieben.
4. **[FEST] Feste Zeiten verschiebt der Planer nie.** Lässt sich eine feste Zeit nicht halten, meldet der Planer `fixed_late` mit frühestem Beginn und der Kette der Gründe, statt einen Plan zu liefern.
5. **[FEST] Zeit.** Die Programmpunkte speichern UTC-Zeitpunkte. Gerechnet wird in Minuten ab Mitternacht des Veranstaltungstags in dessen IANA-Zone. Ortszeiten, die es wegen einer Zeitumstellung nicht gibt oder die doppelt vorkommen, werden abgelehnt. Eine simulierte Uhr (Feld „Simulierte Uhrzeit“) dient für Probelauf und Vorführung.
6. **[FEST] Keine neue Abhängigkeit.** Das Paket `@forge/event-engine` importiert kein anderes Paket.

## Folgen

- Das Beispiel „Hochzeit“ aus dem Kit läuft im Leitstand wie im Referenzfall. Belege:
  - Planer-Tests T01, T02, T06;
  - Dienst-Tests T01–T04;
  - E2E bei 390 px, hell und dunkel.
- [OFFEN] Rollen sind nur Ansichten. Eine Sicherheitsgrenze gibt es nicht, weil CUONG OS keine Mehrbenutzer-Rechte hat.
- [OFFEN] Vorschläge werden nicht gespeichert. Sie verfallen nach 120 s oder zum nächsten betroffenen Beginn, je nachdem, was früher eintritt.
- [ANNAHME] Für 50 Punkte und 15 Ressourcen reicht das Zeitbudget meist nur für „zulässig“ (nicht als optimal bewiesen). CP-SAT wäre hier stärker; ein Ersatz ohne Abhängigkeit ist bewusst gewählt.
- Einzelheiten, Abweichungen und nicht geprüftes Verhalten: [docs/experimente/eventflow.md](../experimente/eventflow.md).
