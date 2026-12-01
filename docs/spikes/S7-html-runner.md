# Spike S7: Interaktive HTML-Dateien unter der strikten FORGE-CSP ausführen

- **Datum:** 2026-12-01
- **Umgebung:** Chromium (Playwright), lokaler HTTP-Server; WebKit/Safari nicht verfügbar → Gerätetest S7b
- **Ergebnis:** → [ADR-0035](../adr/0035-html-apps-isolierter-runner.md)

## Fragen und Messungen

| Variante (Iframe mit `sandbox="allow-scripts"`) | Inline-Skripte der fremden Datei | Grund |
|---|---|---|
| `srcdoc` | blockiert | erbt die CSP der Hauptseite (`script-src 'sha256-…'`) |
| `blob:`-URL | blockiert | lokales Schema → erbt die CSP |
| `data:`-URL | blockiert | lokales Schema → erbt die CSP |
| **dieselbe Datei `#forge-runner`, CSP per Boot-Skript** | **laufen** (inkl. `onclick`) | echte Adresse → eigene Richtlinie |

Im Runner (opake Herkunft „null“) gemessen: kein Zugriff auf `top.document`, `localStorage`, `indexedDB`; `fetch` blockiert (`connect-src 'none'`);
`postMessage` zur Hauptseite funktioniert. Gegenprobe in der Hauptseite: ein nachträglich eingefügtes Inline-Skript bleibt blockiert (dynamisch gesetzte CSP wirkt).

Fallstricke beim Aufbau: Inline-Skripte mit eingebettetem `</script>` müssen maskiert werden; ohne `charset=utf-8` stimmt der Hash bei Umlauten nicht.

## Offene Punkte

- **S7b Gerätetest (Anwender):** Safari auf iPhone/iPad und Mac – HTML-App einlesen, Knopf drücken, neu laden (Zustand bleibt), Hinweis „läuft isoliert ohne Internet“.
