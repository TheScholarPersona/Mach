# ADR-0012: PWA als primäre Auslieferung

- **Status:** Vorläufig (bis Spike S2); Auslieferungsform ergänzt und in Teilen ersetzt durch [ADR-0021](0021-single-file-build.md)
- **Kategorie:** [EMPFEHLUNG] (PWA: Handover §9)
- **Datum:** 2026-11-28
- **Umkehrkosten:** gering

## Entscheidung

FORGE wird als installierbare, offlinefähige PWA ausgeliefert (selbst gehostet oder lokal). Eine native Hülle (Capacitor oder Swift-WebView) wird gebaut, **wenn** Spike S2 unzuverlässige Persistenz auf iOS zeigt **oder** Systemfunktionen (Hintergrundausführung, Dateisystem, Benachrichtigungen) unverzichtbar werden. Der Kern bleibt identisch; nur der StoragePort-Adapter wechselt.

Eine einzelne HTML-Datei ist kein Ziel für die Entwicklungsumgebung, aber ein mögliches Exportziel für einzelne Apps (0.9).

## Konsequenzen

Kein Apple-Entwicklerprogramm nötig, solange keine Hülle gebaut wird. Hosting über HTTPS erforderlich (Service Worker), lokal genügt `localhost`.
