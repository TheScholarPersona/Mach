# ADR-0084: Befehlsmenü und Schnellanlage

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Bedienung), [FEST] (Schnellanlage als gewöhnlicher Command)
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (nur Oberfläche und zwei Lesemethoden bzw. ein Command-Aufruf; kein Schema, keine Migration)
- **Baut auf:** ADR-0025 (Volltextsuche), Roadmap 2027, Arbeitspaket 4 („Befehlsmenü auf der vorhandenen globalen Suche“).

## Kontext

Die Suche über alle Apps gab es nur als Suchfeld auf der Startseite Nexus. Um einen Eintrag zu finden, eine Tabelle zu öffnen
oder kurz etwas festzuhalten, musste man erst dorthin oder in die App wechseln. Auf dem Mac ist ein Tastenkürzel üblich
(Cmd+K); auf dem iPhone braucht es dafür einen sichtbaren Knopf.

## Entscheidung

1. [EMPFEHLUNG] **Ein Menü für alles:** Cmd+K bzw. Strg+K öffnet überall ein Menü; dasselbe Menü öffnet die Lupe in der Kopfzeile.
   - Inhalt: Orte (Nexus, Zeitstrahl, Mind, Systemzustand, Daten & Sicherung, Integrationen, Hilfe), Apps, Tabellen,
     Dashboards, Befehle (Neue App, Backup erstellen, Jetzt synchronisieren, HTML einlesen, Daten/Studio umschalten),
     „Neu in …“ je Tabelle.
   - Ab zwei Zeichen kommen Einträge aus der vorhandenen Volltextsuche über alle Apps (`searchAll`) dazu.
   - Ist bereits ein anderer Dialog offen (z. B. ein Formular), bleibt das Kürzel wirkungslos.
   - Bedienung nur mit der Tastatur: ↑↓, Enter, Esc. Combobox und Listbox mit `aria-activedescendant`.
2. [FEST] **Rangfolge rein und getestet** (`packages/app-service/src/command-menu.ts`).
   - Groß- und Kleinschreibung, Umlaute und ß werden gefaltet.
   - Jedes eingegebene Wort muss in Bezeichnung, Suchwörtern oder Zusatz vorkommen.
   - Wortanfang zählt vor Wortmitte, kurze Bezeichnungen vor langen.
   - Zuletzt Benutztes gibt bei Gleichstand den Ausschlag und steht ohne Eingabe oben.
3. [FEST] **Schnellanlage:** Eine Eingabe mit „+“ am Anfang („+ Titel“, „+ Tabelle: Titel“) bietet Tabellen als Ziel an.
   - Ein Doppelpunkt ohne folgendes Leerzeichen („10:30“) bleibt Teil des Titels.
   - `quickCreate` schreibt nur das Primärfeld als gewöhnliches `record.create`, also mit Journal, Rückgängig und Synchronisation.
   - Ist das Primärfeld kein Text (text, email, phone, url) oder gibt es Pflichtfelder ohne Standardwert, lehnt der Dienst
     mit `quick.needs_form` ab. Die Oberfläche öffnet dann das Formular der Tabelle mit vorbelegtem Titel.
   - Das Menü zeigt vorher an, ob direkt angelegt wird oder das Formular kommt (`commandTargets` mit `quick`).
4. [FEST] **„Zuletzt benutzt“ bleibt im Browser** (`localStorage`, mit Fehlerbehandlung für den privaten Modus).
   - Es ist Bedienkomfort, keine Fachdaten: kein Journal, keine Synchronisation, nicht im Backup.
5. [EMPFEHLUNG] Auf schmalen Bildschirmen zeigt die Kopfzeile nur die Lupe. Die Aktionsleiste bricht dort um, statt die
   Seite zu verbreitern.

## Folgen

- Positiv: Jeder Ort und jeder Eintrag ist mit wenigen Tasten erreichbar, und Festhalten geht ohne Formular. Es gibt keine
  neue Abhängigkeit und kein neues Datenformat.
- Negativ: Das Menü lädt beim Öffnen die Ziele aller Apps (eine Lesetransaktion je App-Modell, aus dem Zwischenspeicher).
- [OFFEN] Ansichten einer Tabelle, einzelne Studio-Bereiche und „Letzte Änderung rückgängig“ sind noch keine Menüeinträge.
  Die Hülle kann dafür heute keine Ansicht direkt ansteuern, und der Verlauf der letzten Transaktionen ist noch keine
  Schnittstelle zur Oberfläche.

## Prüfung

- `packages/app-service/test/command-menu.test.ts` (Rangfolge, Schnellanlage-Erkennung, `quickCreate` mit Rückgängig).
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0084: Befehlsmenü“ (Strg+K, Lupe, Schnellanlage, Volltexttreffer,
  vorbelegtes Formular, Orte, Esc).
