# ADR-0088: Aufgaben zentral

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung), [FEST] (Quellen und Commands)
- **Datum:** 2026-12-14
- **Umkehrkosten:** gering (eine Seite und zwei Dienstmethoden; kein Schema, keine Migration)
- **Baut auf:** ADR-0084 (Schnellanlage), ADR-0085 (Fällig auf der Startseite), Roadmap 2027, Arbeitspaket 8
  („Aufgaben zentral sichtbar machen“).

## Kontext

Aufgaben liegen in mehreren Apps: in der Aufgaben-Vorlage, im Projekt-Leadership-OS, im CRM als Erinnerungen, in eigenen Apps.
Die Karte „Fällig“ (ADR-0085) zeigt nur Überfälliges, Heutiges und die nächsten Tage. Was ohne Datum oder später ansteht,
war nur in der jeweiligen App zu sehen.

## Entscheidung

1. [FEST] **Aufgabenquellen sind die Fällig-Quellen** aus ADR-0085: Tabelle, Datumsfeld, optional Erledigt-Feld. Es gibt
   keine zweite Einstellung. „Aufgabenquellen wählen“ öffnet denselben Dialog wie „Startseite anpassen“.
   - [ANNAHME] Wer eine Tabelle unter „Fällig“ sehen will, will sie auch in der Aufgabenliste sehen.
2. [EMPFEHLUNG] **Eigene Seite „Aufgaben“.** Sie ist erreichbar über die Seitenleiste, über „Alle Aufgaben“ in der Karte
   „Fällig“ und über das Befehlsmenü.
   - Die Seite zeigt alle offenen Einträge (`tasks()`), gruppiert nach Überfällig, Heute, Nächste 7 Tage, Später und Ohne Datum
     (`taskBucket`).
   - Erledigtes fehlt (gleiche Erkennung wie in ADR-0085).
   - Je Quelle höchstens 500 und insgesamt 1000 Einträge, sonst ein Hinweis.
3. [FEST] **Abhaken** über `completeDue` (ADR-0085): gewöhnliches `record.update` mit Rückgängig.
4. [FEST] **„+ Aufgabe“** (`addTask`) legt mit einem `record.create` an: Titel ins Primärfeld, optional Datum ins Datumsfeld.
   - Nur in Aufgabenquellen (`tasks.no_source`), nur wenn die Schnellanlage erlaubt ist (`quick.needs_form`).
   - Ungültiges Datum: `tasks.date`; leerer Titel: `quick.empty`.
   - Ein Zeitpunktfeld erhält 9 Uhr Ortszeit des Geräts (`taskDateValue`).
5. [EMPFEHLUNG] **Filter nach App**, sobald Quellen aus mehreren Apps stammen. Die Wahl gilt pro Browser (`localStorage`).

## Folgen

- Positiv: Ein Ort für alles Offene, ohne neue Datenstruktur. Journal, Sync und Rückgängig bleiben wie gehabt.
- Negativ: Es gibt keine eigenen Aufgabenfelder wie Priorität oder Wiederholung; die Seite zeigt, was die Quelltabellen haben.
- [OFFEN] Sortieren nach Priorität, Wiederholungen und Verschieben per Ziehen sind nicht Teil dieses Schritts.
  Dasselbe gilt für eine Kalenderansicht über alle Apps (Arbeitspaket 9).

## Prüfung

- `packages/app-service/test/tasks.test.ts`:
  - Einteilung, auch über den Jahreswechsel;
  - Datum für neue Aufgaben;
  - Dienst mit Gruppen und Abhaken mit Rückgängig;
  - „+ Aufgabe“ mit `tasks.no_source`, `tasks.date` und `quick.empty`.
  - Zusätzlich lokal unter `TZ=Pacific/Kiritimati` und `TZ=America/Los_Angeles` geprüft.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0088“: Seite aus „Fällig“ öffnen, Heutiges und Einträge ohne Datum, „+ Aufgabe“
  mit Datum, Abhaken und Rückgängig, Eintrag öffnen.
