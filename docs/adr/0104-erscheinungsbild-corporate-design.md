# ADR-0104: Erscheinungsbild nach dem Corporate Design Cuong Nguyen

- **Status:** Akzeptiert (ersetzt ADR-0039 Punkte 2 und 5 sowie ADR-0043 Punkt 4)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-26
- **Umkehrkosten:** gering (nur Stylesheet, Bildmarke und Symbole der Seite; Kern und Daten unberührt)

## Kontext

Der Anwender hat ein eigenes Corporate Design (Version 1.0, Fassung ohne Claim) und möchte es angewendet sehen.
Bisher war CUONG OS an Studio 3.0 angelehnt: Violett als Akzent, runde Ecken, Schatten, Verläufe, „C“ als Bildmarke.

## Entscheidung

1. [FEST] **Farben:** Die Oberfläche nutzt nur die neun Markenfarben als `--cn-*` und Mischungen daraus für Zustände wie „ausgewählt“. Hell liegt auf Papierweiß und Weiß. Dunkel liegt auf Tinte und Nachtblau mit Flieder als Akzent. Seitenleiste und Kopfbereich der Startseite sind immer Nachtblau.
2. [FEST] **Ausnahme Signalfarben:** Grün, Gelb und Rot bleiben für „in Ordnung“, „Hinweis“ und „Fehler“. Die Marke kennt dafür keine Farben, und Warnungen müssen erkennbar bleiben.
3. [FEST] **Schrift:** Georgia Regular für Titel, Helvetica für alles andere, mindestens 16 px im Fließtext, normale Laufweite, keine Versalien. Es sind Systemschriften mit Ersatz (Times New Roman, Arial), also keine Webschrift.
4. [FEST] **Form:** gerade Ecken, keine Schatten, keine Verläufe, keine Weichzeichner. Echte Kreise (Punkte, Knoten im Graphen) bleiben.
5. [FEST] **Monogramm CN:** unveränderte Pfade der Fassung mit fünf Linien, 36 px hoch, weiß auf Nachtblau. Das Zeichen für Browser und Home-Bildschirm ist das gelieferte Favicon, eingebettet statt verlinkt (ADR-0021).
6. [FEST] **Linienmotiv** nur auf der Startseite. Es kommt von rechts, wird angeschnitten und läuft nie durch Text.
7. [EMPFEHLUNG] **Diagramme:** Hauptreihe Nachtblau (dunkel: Flieder), weitere Reihen aus den Markenfarben, hell und dunkel abwechselnd. Die Töne sind verwandt; die Zuordnung trägt deshalb immer auch die Legende. Auf Stahlblau steht kein kleiner Text.

## Folgen

- Der Anzeigename „CUONG OS“ bleibt (ADR-0052). Die Regel „nie in Großbuchstaben“ gilt dem Personennamen.
- [ANNAHME] Jede Ausgabe von CUONG OS trägt damit die persönliche Marke des Anwenders. Für eine Weitergabe an Dritte wäre ein neutrales Erscheinungsbild nötig.
- [OFFEN] Statusseite des Relays und Ansicht des Feature-Katalogs behalten vorerst ihr eigenes, schlichtes Aussehen.
- Bedienelemente und ihre Kennungen bleiben unverändert.
