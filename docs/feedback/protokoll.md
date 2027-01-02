# Feedback-Protokoll

Siehe [README](README.md) für Ablauf und Vorlage. Neueste Einträge oben.

## Offen

(keine)

## Umgesetzt

### F-013 Datums- und Zeitfelder übernehmen jede getippte Ziffer
- Beobachtung: Wer in „Planung“ ein Datum tippte, verschob die Aufgabe schon mit der ersten Ziffer; das Feld verschwand, und die Aufgabe stand
  auf einem falschen Tag. Derselbe Fehler steckte im ersten Stand der Skyline und fiel dort auf: Aus 16:45 wurde 17:45. Bei den Mitteilungen
  wurde jede halbe Uhrzeit gespeichert, ohne sichtbare Folge.
- Betroffene Stage: 02_umsetzen
- Ursache: Textfelder melden `change` erst beim Verlassen. Felder für Datum und Uhrzeit melden es schon, sobald der Wert vollständig ist, und
  das ist er bei einem vorbelegten Feld nach jeder Ziffer. Die vorhandenen Browserprüfungen setzten den Wert in einem Schritt und sahen es nicht.
- Änderung: Was sofort gespeichert wird, läuft bei diesen Feldern über `onSettled`: Eingabetaste, Verlassen oder eine Pause.
- Test: „Planung: Beim Tippen eines Datums verschwindet das Feld“ in `tests/e2e/forge-web.e2e.mjs` und „Skyline: Wer eine Uhrzeit tippt, behält
  das Feld und bekommt genau diese Uhrzeit“ in `tests/e2e/skyline.e2e.mjs`.
- Status: umgesetzt (`onSettled` in `apps/forge-web/src/ui/dom.ts`).

### F-012 HTML-Apps starten im Server-Betrieb nicht mehr
- Beobachtung: Nach dem Einbau der Mitteilungen meldete jede eingebettete HTML-App „Der Runner hat nicht geantwortet“, aber nur mit
  Anwendungsserver. Der Browsertest des Servers fand es vor dem Commit.
- Betroffene Stage: 02_umsetzen
- Ursache: Der Runner lädt dieselbe Datei in einem abgeschotteten Rahmen, also laufen dort auch alle Module. Ein Modul griff schon beim
  Laden auf `navigator.serviceWorker` zu; in diesem Rahmen wirft das, und die Seite blieb stehen.
- Änderung: Browser-Schnittstellen nicht beim Laden eines Moduls ansprechen, sondern aus `main()`, das im Runner nicht läuft.
- Test: „HTML-App: Zustand liegt auf dem Server“ in `tests/e2e/server.e2e.mjs`.
- Status: umgesetzt (`listenForTaps` in `apps/forge-web/src/ui/notifications.ts`).

### F-011 E2E-Lauf über Mitternacht
- Beobachtung: CI rot bei einem Lauf von 23:55 bis 00:02 Uhr (UTC). Der Browsertest wartete vergeblich auf den Hinweis der Automation
  „Datum erreicht“; derselbe Stand war lokal grün.
- Betroffene Stage: 04_pruefen
- Ursache: Der Test merkt sich „heute“ und benutzt es Minuten später für einen Eintrag. Lag Mitternacht dazwischen, war das Datum von
  gestern, und die Automation fand nichts. Nachgestellt: Ein Wechsel der Zeitzone vor dieser Stelle ergibt dieselbe Meldung an derselben Zeile.
- Änderung: Beginnt der Durchlauf weniger als 45 Minuten vor Mitternacht, läuft er in einer Zeitzone, in der es gerade nach 22 Uhr ist.
- Test: `tools/test/no-midnight.test.mjs` prüft die Wahl der Zone für alle Ausgangszonen.
- Status: umgesetzt (`tests/e2e/setup/no-midnight.mjs`).

### F-010 Dokumentprüfung verlangt Build-Ausgaben vor dem Build
- Beobachtung: CI rot nach dem Workflow „Feature-Katalog“: `catalog/dist/…` „gibt es nicht“; lokal grün, weil `dist/` vom letzten
  Build noch lag.
- Betroffene Stage: 04_pruefen
- Ursache: `pnpm lint` (mit `tools/check-docs.mjs`) läuft in der CI vor `pnpm build`.
- Änderung: Pfade unter `dist/` werden in der Pfadprüfung übersprungen.
- Status: umgesetzt (`tools/check-docs.mjs`).

### F-009 E2E abhängig vom Wochentag
- Beobachtung: Am Sonntag scheiterte der Kalendertest „Ziehen auf den Nachbartag“; lokal an anderen Tagen grün.
- Betroffene Stage: 04_pruefen
- Ursache: Der Nachbartag lag in der nächsten Woche bzw. die Zielzelle wurde von der Meldung „Angelegt“ verdeckt.
- Änderung: Nachbartag am Sonntag ist der Vortag; Zielzelle vor dem Ziehen in die Mitte gescrollt.
- Status: umgesetzt (`tests/e2e/forge-web.e2e.mjs`).

### F-008 Schritte des Abschlusses hängen am Gedächtnis
- Beobachtung: Die Reihe „Release-Dateien, SHA256SUMS, README-Absatz, Bericht“ stand nur im Sitzungskontext und ging nach einer
  Zusammenfassung teilweise verloren.
- Betroffene Stage: 03_dokumentieren, 05_abschliessen
- Ursache: ungeschriebener Ablauf.
- Änderung: als Stage-Contracts festgehalten (ADR-0074). Zusätzlich automatische Prüfungen in `verify`:
  - jede ADR-Datei hat eine Zeile in `docs/adr/README.md`;
  - `release/SHA256SUMS` passt zu den Dateien;
  - jeder Link in `docs/CONTEXT.md` und in den Stage-Contracts führt zu einer vorhandenen Datei.
- Test: Eine absichtlich fehlende README-Zeile lässt `verify` scheitern.
- Status: umgesetzt (`docs/workflows/funktionsschritt/`, `tools/check-docs.mjs` in `pnpm lint`). Die erste Prüfung fand ein
  als Bild gedeutetes Syntaxbeispiel in `docs/adr/README.md`.

### F-007 Browser-Absturz in der CI mit echten Ordner-Handles
- Beobachtung: Die Chrome-Headless-Shell der CI beendete sich beim Ordnerabgleich mit OPFS-Handles ohne Meldung; lokal lief alles.
- Betroffene Stage: 04_pruefen, 05_abschliessen
- Ursache: Verhalten des Browsers in der CI-Umgebung.
- Änderung: E2E verwendet einen Ordner im Arbeitsspeicher (`window.__e2eVault`); Browser-Ausgaben in der CI über
  `tests/e2e/setup/debug-env.mjs`.
- Status: umgesetzt (`tests/e2e/forge-web.e2e.mjs`).

### F-006 IndexedDB-Fehler ließ einen Dialog hängen
- Beobachtung: `put` mit einem nicht kopierbaren Wert warf synchron; das Promise wurde nie erfüllt.
- Betroffene Stage: 02_umsetzen
- Ursache: synchroner Fehler innerhalb eines Promise-Konstruktors ohne `try/catch` um den Aufruf.
- Änderung: IndexedDB-Aufrufe in `try/catch` mit `reject`; Rückfall auf den Arbeitsspeicher.
- Status: umgesetzt (`apps/forge-web/src/ui/folder-link.ts`).

### F-005 Katalog meldet UNASSIGNED für neue Dienstmethoden
- Beobachtung: mehrfach nach neuen API-Methoden.
- Betroffene Stage: 03_dokumentieren
- Ursache: Methode nur in `technical.api` oder nur in `owns.api` eingetragen.
- Änderung: Regel „beide Listen“ im Stage-Contract 03.
- Status: umgesetzt (Stage 03, Schritt 2).

### F-004 E2E-Prüfung mit `:text-is` brüchig
- Beobachtung: Text mit eingebetteten Elementen (z. B. kursiv) wurde nicht gefunden.
- Betroffene Stage: 02_umsetzen
- Ursache: `:text-is` vergleicht nicht den zusammengesetzten Text verschachtelter Elemente.
- Änderung: bei gemischtem Inhalt `$$eval(…, els => els.map(e => e.textContent))` verwenden.
- Status: umgesetzt (Literatur-Block in `tests/e2e/forge-web.e2e.mjs`).

### F-003 Neue Texte ohne Übersetzung
- Beobachtung: nach jeder UI-Erweiterung Dutzende fehlende Einträge in `en.json`.
- Betroffene Stage: 03_dokumentieren
- Ursache: Übersetzung erst am Ende nachgezogen.
- Änderung: `node tools/check-i18n.mjs` läuft in `pnpm lint`; Stage 03 nennt Sortierung und Format.
- Status: umgesetzt (`tools/check-i18n.mjs`, Stage 03, Schritt 4).

### F-002 Vorlage fehlt in der Galerie
- Beobachtung: neue Vorlage im Schema vorhanden, im Browser nicht auswählbar.
- Betroffene Stage: 02_umsetzen
- Ursache: Registrierung in `apps/forge-web/src/templates/index.ts` vergessen.
- Änderung: Regel im Stage-Contract 02.
- Status: umgesetzt (Stage 02, „Vorlage“).

### F-001 Formatierer ändert Dateien nach dem Schreiben
- Beobachtung: Gezielte Ersetzungen schlugen fehl, weil die Datei auf der Platte inzwischen anders formatiert war.
- Betroffene Stage: 02_umsetzen, 04_pruefen
- Ursache: automatische Formatierung nach dem Schreiben.
- Änderung: vor gezielten Änderungen die Datei neu lesen.
- Status: umgesetzt (Stage 04, Ablauf).
