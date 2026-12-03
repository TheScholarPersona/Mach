# ADR-0032: Wissensgraph „Mind“ – abgeleitet aus Verknüpfungen und Wiki-Verweisen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0030](0030-wiki-markdown.md) (Wiki-Verweise), [ADR-0021](0021-single-file-build.md) (Einzeldatei, CSP)
- **Umkehrkosten:** gering

## Kontext

Studio 3.0 hat einen Wissensgraph „Mind“ (Paritätsliste Zeile 17). In FORGE gibt es zwei Arten von Beziehungen zwischen Einträgen:
Verknüpfungsfelder (n:1, Fremdschlüssel) und Wiki-Verweise `[[Titel]]` in Markdown-Feldern. Ein Graph soll beides sichtbar und erkundbar machen,
ohne neue gespeicherte Struktur und ohne Bibliothek (Einzeldatei, Größe).

## Entscheidung

1. [FEST] **Nichts wird gespeichert.** Der Graph wird bei Bedarf aus den Daten berechnet: Knoten = lebende Einträge, Kanten = n:1-Verknüpfungen und aufgelöste Wiki-Verweise (gleiche Tabelle, Vergleich wie ADR-0030).
   Rohdaten liest `data-engine/graph.ts` (SQL nur dort), die Auswertung liegt in `app-service/mind.ts`.
2. [EMPFEHLUNG] **Zwei Sichten:** Überblick (am stärksten verbundene Einträge, höchstens 400, standardmäßig ohne unverbundene) und Umgebung eines Eintrags (1–3 Schritte, Breitensuche).
   Gelesen werden höchstens 2000 Einträge je Tabelle und 8000 insgesamt (die zuletzt geänderten); Begrenzungen werden angezeigt.
3. [EMPFEHLUNG] **Eigenes Layout** (Fruchterman–Reingold, `view-model/graph-layout.ts`): deterministisch (Start auf einer Spirale, kein Zufall), rein, property-getestet;
   es läuft im Worker (300 Knoten ≈ 0,1 s), damit die Oberfläche nicht stockt. Keine Graph-Bibliothek (d3-force, cytoscape: 30–400 KB).
4. [FEST] Darstellung als SVG über DOM-APIs (kein `innerHTML`). Verschieben und Zoomen mit Maus, Finger (auch zwei Finger) und Schaltflächen;
   Punkte und Schrift behalten beim Zoomen ihre Bildschirmgröße. Punkte sind per Tastatur erreichbar; eine **Listenansicht** zeigt dieselben Informationen ohne Grafik.
5. [EMPFEHLUNG] Farben je Tabelle aus der geprüften Diagrammpalette (ADR-0024); Kantenart zusätzlich über die Linienform (durchgezogen = Verknüpfung, gestrichelt = Wiki-Verweis), nicht nur über Farbe.
6. [EMPFEHLUNG] Aus jedem Eintrag führt „Im Graph“ zur Umgebung; aus dem Graph führt „Öffnen“ zum Eintrag.

## Folgen

- Bei sehr großen Datenbeständen zeigt der Überblick nur einen Ausschnitt; vollständige Analyse (z. B. Cluster, Pfade) ist [OFFEN].
- n:m-Verknüpfungen (Verknüpfungstabellen) erscheinen erst, wenn sie in der Oberfläche nutzbar sind (Paritätsliste Zeile 5) – [OFFEN].
- Verbindungen über App-Grenzen gibt es nicht, weil es weder Verknüpfungen noch Wiki-Verweise über Apps hinweg gibt.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Gespeicherte Kantentabelle | Zweite Wahrheit, bei jedem Schreiben zu pflegen |
| d3-force / cytoscape.js | Größe in der Einzeldatei, Abhängigkeit; das Layout ist mit ~100 Zeilen testbar selbst umzusetzen |
| Canvas statt SVG | Schlechter zugänglich (keine fokussierbaren Elemente); SVG reicht für einige Hundert Knoten |
