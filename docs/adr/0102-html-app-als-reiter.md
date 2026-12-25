# ADR-0102: HTML-App als Reiter in einer App

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-25
- **Umkehrkosten:** gering (die Einbettung liegt in den Einstellungen der HTML-App; ohne Einbettung ändert sich nichts)

## Kontext

Interaktive HTML-Dateien laufen seit ADR-0035 als eigenständige HTML-Apps in einer isolierten Sandbox. Über die Datenbrücke (ADR-0042) erreichen sie freigegebene Tabellen.
Der Anwender möchte solche Seiten direkt in eine App einbetten und dort nutzen, statt zwischen App und HTML-App zu wechseln.

Auf die Rückfrage hat er gewählt:
- Ort: **als Reiter in einer App**. Nicht gewählt: Dashboard-Kachel, Datensatz, HTML direkt einfügen.
- Sicherheit: **weiter abgeschottet**. Also kein Netz, keine externen Skripte, Daten nur über `window.forge`.

[FEST] ADR-0099 sieht bis 1.0 nur Verlässlichkeit vor. Dieser Schritt ist eine vom Anwender ausdrücklich gewünschte Ausnahme. Er ist klein, weil er Runner, Datenbrücke und Speicherung wiederverwendet.

## Entscheidung

1. [FEST] **Speicherung:** `_forge_html_app.settings.embed = { appId, label, mode }`. Es gibt keine Plattform-Migration und keine Änderung am Schema der App-Definition. Die Änderung steht im Journal (`html.embed`, ohne Daten). Eine HTML-App hat höchstens eine Einbettung.
2. [FEST] **Zugriff:** Eine eingebettete HTML-App erreicht alle nicht archivierten Tabellen ihrer App mit dem Recht der Einbettung („Lesen und schreiben“, Vorgabe, oder „Nur lesen“). Das gilt auch für Tabellen, die später dazukommen. Die Datenbrücke berechnet das bei jedem Aufruf im Dienst (`effectiveHtmlGrants`). Ausdrückliche Freigaben (ADR-0042) bleiben bestehen; eine ausdrückliche Schreibfreigabe gewinnt gegen „Nur lesen“.
3. [FEST] **Sicherheit unverändert:** Der Reiter nutzt denselben Runner wie die HTML-App-Seite, also opake Sandbox, eigene CSP, kein Netz. Schreiben läuft über die normalen Commands mit Journal und „Rückgängig“, Akteur `html:<ID>`. Einbetten und Aufheben darf nur der Designer.
4. [EMPFEHLUNG] **Oberfläche:**
   - Auf der Seite der HTML-App öffnet „In App einbetten …“ einen Dialog mit App, Name des Reiters und Zugriff. Danach öffnet sich die App.
   - In der App steht der Reiter neben den Dashboards. Suche und Ansichten sind dort ausgeblendet.
   - Aktualisierungen der App starten die Seite nicht neu. Ihr Zustand im Browser bleibt also erhalten.
   - Abgelöste HTML-Apps erscheinen nicht als Reiter.
5. [FEST] **Aufräumen:** Wird die App gelöscht, wird die Einbettung aufgehoben (wie die Freigaben).

## Folgen

- Die Dienst-API wächst um `embedHtmlApp(id, {appId, label?, mode?} | null)` und `embeddedHtmlApps(appId)`.
- [ANNAHME] HTML-Apps werden nicht synchronisiert (ADR-0082). Der Reiter erscheint deshalb nur auf dem Gerät, auf dem die HTML-App eingelesen wurde.
- [ANNAHME] Wird die Einbettung aufgehoben, endet der Zugriff aus der Einbettung. Ausdrückliche Freigaben bleiben.
- [OFFEN] Diese Varianten sind nicht gebaut: Dashboard-Kachel, Einbettung im Datensatz, HTML direkt einfügen, Netz nach Freigabe. Ebenso keine Ereignisse „Daten geändert“ an die Seite (ADR-0042, Folgen).
