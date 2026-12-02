# ADR-0053: Ausgelieferte Datei heißt `cuong-os.html`

- **Status:** Akzeptiert
- **Kategorie:** [FEST]
- **Datum:** 2026-12-02
- **Löst ab:** den Dateinamen aus ADR-0021 (`forge.html`); alles Übrige an ADR-0021 gilt weiter
- **Umkehrkosten:** gering

## Kontext

Nach der Umbenennung in CUONG OS (ADR-0052) wünscht der Anwender, dass auch die ausgelieferte Datei so heißt. ADR-0052 hatte das offen gelassen.

## Entscheidung

1. [FEST] Der Build erzeugt genau eine Datei **`cuong-os.html`** ohne externe Ressourcen (sonst unverändert ADR-0021); CI und `check:singlefile` prüfen diesen Namen.
2. [FEST] Das Relay wird im Release als **`cuong-os-relay.mjs`** ausgeliefert (Quelle weiterhin `tools/forge-relay/relay.mjs`).
3. [FEST] Unverändert bleiben die internen Kennungen: Runner-Marke `#forge-runner`, Formate `forge.*`, `window.forge`, Speicher- und Einstellungsschlüssel.

## Folgen

- [FEST] Daten gehen nicht verloren: OPFS, localStorage und Einstellungen hängen an der Herkunft (Schema, Host, Port), nicht am Dateinamen.
  Wer `cuong-os.html` unter derselben Adresse öffnet wie bisher `forge.html`, sieht seinen Arbeitsbereich unverändert.
- [ANNAHME] Ein Home-Bildschirm-Symbol, das auf `…/forge.html` zeigt, muss neu angelegt werden (oder die alte Datei bleibt vorerst liegen).
- Ältere Dokumente nennen weiterhin `forge.html`; gemeint ist dieselbe Datei.
