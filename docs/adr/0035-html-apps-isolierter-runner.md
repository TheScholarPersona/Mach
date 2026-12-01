# ADR-0035: Interaktive HTML-Dateien als „HTML-Apps“ – isolierter Runner, CSP per Boot-Skript, Zustand in FORGE

- **Status:** Akzeptiert
- **Kategorie:** [FEST] (Sicherheitsrahmen), [EMPFEHLUNG] (Umfang)
- **Datum:** 2026-12-01
- **Ändert:** [ADR-0021](0021-single-file-build.md) in einem Punkt: Die strikte CSP wird nicht mehr als statisches `<meta>` ausgeliefert, sondern vom ersten Element im `<head>` (Boot-Skript) gesetzt – inhaltlich unverändert, ergänzt um `frame-src 'self'`.
- **Ergänzt:** [07-sicherheit.md](../architecture/07-sicherheit.md) (T1, neu T15)
- **Umkehrkosten:** mittel (Format der gespeicherten HTML-Apps), gering (Runner)

## Kontext

Der Anwender möchte eigene interaktive HTML-Dateien (Einzeldatei-Tools mit Skripten, z. B. Fachmodule aus Studio 3.0) in FORGE einlesen und nutzen.
Entscheidungen des Anwenders (2026-12-01): **Einbetten + Datenbrücke** (zwei Schritte K1/K2), **Zustand in FORGE speichern** (localStorage-Ersatz), **nie Netzwerkzugriff**.

Problem: FORGE läuft unter einer strikten CSP (keine fremden Skripte). Eingebettete Dokumente aus `srcdoc`, `blob:` oder `data:` **erben** diese Richtlinie –
in Spike S7 (Chromium) wurden ihre Skripte in allen drei Fällen blockiert. Die CSP der Hauptseite zu lockern kommt nicht in Frage.

## Entscheidung

1. [FEST] **Runner = dieselbe Datei mit eigener Richtlinie.** Eine HTML-App läuft in einem `<iframe sandbox="allow-scripts allow-forms allow-modals allow-downloads">`
   **ohne `allow-same-origin`**, das `forge.html#forge-runner` lädt. Weil die Seite eine echte Adresse ist (kein `srcdoc`/`blob:`), erbt sie die CSP nicht.
   Das **Boot-Skript** (erstes Element im `<head>`, vor allem anderen) setzt die Richtlinie:
   - FORGE: die bisherige strikte CSP (Hashes, kein `'unsafe-inline'`), neu `frame-src 'self'`.
   - Runner – **nur wenn** `#forge-runner` **und** eingebettet **und** `self.origin === 'null'` (opake Sandbox): `script-src 'unsafe-inline' 'unsafe-eval'`, sonst nichts –
     `default-src`, `connect-src`, `frame-src`, `worker-src`, `form-action`, `base-uri` jeweils `'none'`; Bilder/Schriften/Medien nur `data:`/`blob:`.
   Die Herkunftsprüfung ist entscheidend: Bettet eine **fremde** Seite `forge.html#forge-runner` ohne Sandbox ein, hätte fremder Code sonst die Herkunft von FORGE
   und damit Zugriff auf dessen Daten. Ohne opake Herkunft gilt die strikte Richtlinie (E2E-Angriffsprobe von fremder Herkunft).
2. [FEST] **Isolation:** Opake Herkunft → kein Zugriff auf die FORGE-Seite, OPFS, IndexedDB, Cookies; kein Netzwerk (CSP). Der Runner nimmt Nachrichten nur von der
   einbettenden Seite an; die FORGE-Seite nur von ihrem eigenen Iframe-Fenster. Das fremde HTML wird im Runner per `document.write` geschrieben – die **einzige**
   erlaubte Stelle (Lint-Ausnahme mit Begründung); Regel 4 gilt für FORGE-Code unverändert.
3. [EMPFEHLUNG] **Speicherung:** Plattform-Migration 4 – `_forge_html_app` (Name, aktuelle Fassung), `_forge_html_version` (Inhalt, SHA-256, Größe, Analyse; die letzten 10 Fassungen),
   `_forge_html_state` (Schlüssel/Wert je App). Alles in der Arbeitsbereichs-Datenbank → in jedem (auch verschlüsselten) Backup.
   Änderungen schreiben ins Journal (`html.import/update/rename/delete/state`); beim Zustand nur Schlüssel und Größe, keine Werte. Rückgängig über Fassungen statt Journal.
   Grenzen: Datei ≤ 20 MB, Zustand ≤ 20 MB je App. Einlesen/Ändern/Löschen nur mit Designer-Rolle.
4. [EMPFEHLUNG] **Zustand:** Der Runner ersetzt `localStorage` (Methoden und Eigenschaftszugriff) mit den gespeicherten Werten; Änderungen gehen gebündelt (200 ms) an FORGE.
   `sessionStorage` ist ein flüchtiger Ersatz. IndexedDB und Cookies werden nicht ersetzt – die Analyse beim Einlesen weist darauf hin.
5. [EMPFEHLUNG] **Analyse beim Einlesen** (ohne Ausführung): Titel, externe Adressen (werden blockiert), Nutzung von Netzwerk, IndexedDB, Cookies → Hinweise auf der Seite.
6. [EMPFEHLUNG] **Kompatibilität mit Studio 3.0:** Module, die vom Gastgeber synchron `parent.ForgeLeadership` (read/write/recovery) erwarten, bekommen im Runner
   ein Ersatzobjekt in ihrem eigenen Fenster; die Daten liegen im FORGE-Zustand der App. Praxistest: das 485-KB-Modul „Project Leadership“ aus Studio 3.0 läuft und behält Daten über Neuladen.
7. [OFFEN] **K2 Datenbrücke:** freigegebene, asynchrone Schnittstelle (`forge.query/create/update` per Nachrichten) mit Rechten je HTML-App (Tabellen lesen/schreiben),
   Schreiben über Commands mit Akteur `html:<id>` (Journal, Rückgängig).

## Folgen

- `tools/check-singlefile.mjs` prüft jetzt das Boot-Skript: strikte CSP ohne unsichere Quellen und mit `frame-src 'self'`, Runner-CSP ohne Netzwerk/Frames/Worker,
  Herkunftsprüfung vorhanden, kein zusätzliches statisches CSP-`<meta>`.
- HTML-Apps brauchen eine http(s)- oder localhost-Adresse; unter `file://` zeigt FORGE einen Hinweis.
- Safari/WebKit ist hier nicht automatisiert getestet → **Gerätetest S7b** (iPhone/iPad, Mac): Runner startet, Isolation (Herkunft „null“), Zustand bleibt.
- Dateien mit CDN-Bibliotheken laufen nur, wenn sie diese eingebettet mitbringen (Entscheidung „nie Netzwerk“).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| CSP der Hauptseite um `'unsafe-inline'` erweitern | Hebt den Schutz von FORGE vor Script-Injection auf (T1) |
| `srcdoc`/`blob:`/`data:`-Iframe | erbt die strikte CSP – Skripte laufen nicht (Spike S7) |
| Zweite Datei `runner.html` | bricht die Einzeldatei-Regel (ADR-0021) |
| Neues Fenster/Tab | gleiche CSP-Vererbung bei `blob:`; keine Integration (Zustand, Navigation) |
| HTML in FORGE-App umwandeln | vom Anwender nicht gewählt; Skriptlogik ginge verloren |
