# ADR-0089: Kalender über alle Apps

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung), [FEST] (Quellen, Zeitraum, nur lesen)
- **Datum:** 2026-12-14
- **Umkehrkosten:** gering (eine Seite, zwei Dienstmethoden, ein Schlüssel in den Nexus-Einstellungen; kein Schema, keine Migration)
- **Baut auf:** ADR-0085 (Fällig auf der Startseite), ADR-0088 (Aufgaben zentral), Roadmap 2027, Arbeitspaket 9
  („Einen appübergreifenden Kalender aufbauen“).

## Kontext

Jede App mit Datumsfeld hat eine eigene Kalenderansicht (Monatsraster in `views.ts`). Termine, Fälliges und Projekte aus
mehreren Apps ließen sich aber nicht gemeinsam sehen. Die Aufgabenseite (ADR-0088) ist eine Liste und zeigt keine Termine,
die keine Aufgaben sind, und keine mehrtägigen Einträge.

## Entscheidung

1. [FEST] **Kalenderquellen** sind Tabelle, Beginn-Feld und optional Ende-Feld (`CalendarSource`). Sie liegen in den
   Nexus-Einstellungen unter `calendar` (pro Gerät, im Backup, nicht synchronisiert – wie ADR-0085).
   - Fehlt `calendar`, gelten die Aufgabenquellen (`calendarFromDue`: Datumsfeld als Beginn). Eine leere Liste ist eine
     bewusste eigene Wahl („nichts zeigen“).
   - Geprüft beim Speichern: `calendar.table`, `calendar.start_field`, `calendar.end_field` (Datum oder Zeitpunkt).
   - Höchstens 20 Quellen; ein Ende gleich dem Beginn wird verworfen.
   - [ANNAHME] Wer Aufgabenquellen gewählt hat, will diese Einträge zuerst auch im Kalender sehen; eine zweite Pflicht-Einstellung
     wäre eine Hürde.
2. [FEST] **`calendarEvents(from, to)`** liest nur. Der Zeitraum umfasst höchstens 62 Tage (`calendar.range`), damit ein
   Monatsraster (42 Tage) mit Reserve passt.
   - Abfrage je Quelle über `runQuery`: Beginn vor dem Tag nach `to` und (Ende ab `from` oder Beginn ab `from`). Mehrtägige
     Einträge, die vor dem Zeitraum beginnen, erscheinen also.
   - Zeitpunkte zählen nach dem lokalen Kalendertag (`dayBound`, `dayOf`); ein Ende vor dem Beginn zählt als eintägig, mehr
     als 366 Tage werden gekappt (`eventEnd`).
   - Erledigt-Kennzeichen aus dem Erledigt-Feld der gleichnamigen Aufgabenquelle, sonst `false`.
   - Je Quelle höchstens 500, insgesamt 2000 Einträge, sonst `truncated`.
3. [EMPFEHLUNG] **Seite „Kalender“** in der Seitenleiste und im Befehlsmenü.
   - Monatsraster aus `calendarMonth` (view-model), ◀ ▶ und „Heute“.
   - Unter dem Raster die Tagesliste des gewählten Tages (Standard heute). Auf schmalen Bildschirmen (iPhone) zeigt das Raster
     nur Punkte, die Tagesliste trägt die Einträge.
   - Ein Klick öffnet den Eintrag in seiner App. Bearbeiten, Verschieben per Ziehen und Anlegen bleiben in der App-Ansicht.
   - Filter nach App bei mehreren Apps (`localStorage`).
   - „Kalender anpassen“ wählt Quellen mit Beginn und Ende; „Wie Aufgabenquellen“ verwirft die eigene Wahl.

## Folgen

- Positiv: Ein Blick auf den Monat über alle Apps, ohne neue Datenstruktur und ohne Schreibwege.
- Negativ: Keine Wochen- oder Tagesansicht mit Uhrzeiten, keine Farben je App; Zeitpunkte erscheinen nur mit Uhrzeit als Text.
- [OFFEN] Anlegen und Verschieben im übergreifenden Kalender, Wochenansicht, iCal-Export und Abonnieren externer Kalender
  sind nicht Teil dieses Schritts.

## Prüfung

- `packages/app-service/test/calendar.test.ts`:
  - Zeitraum, Grenzen für Datum und Zeitpunkt, Ende eines Eintrags;
  - tolerantes Lesen gespeicherter Quellen;
  - abgeleitet aus den Aufgabenquellen mit Erledigt-Kennzeichen und `calendar.range`;
  - eigene Quellen mit den drei Prüfcodes, leere Wahl, Zurücksetzen;
  - mehrtägige Einträge über den Monatswechsel.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0089“: Heutiges im Raster und in der Tagesliste, Monatswechsel zu einem Eintrag
  in 30 Tagen, Eintrag öffnen, eigene Quellen speichern und zurücksetzen.
