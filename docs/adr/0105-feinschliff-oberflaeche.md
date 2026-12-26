# ADR-0105: Feinschliff der Oberfläche

- **Status:** Akzeptiert (ergänzt ADR-0104)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-26
- **Umkehrkosten:** gering (Stylesheet, Kopf der Startseite, `ui/motif.ts`)

## Kontext

Der Anwender wünscht eine Oberfläche, die hochwertig und futuristisch wirkt. Das Corporate Design verbietet die üblichen Mittel dafür: Schatten, Verläufe, Rundungen, zusätzliche Farben. Die Wirkung muss aus Größe, Weißraum, Linien und Bewegung kommen.

## Entscheidung

1. [FEST] **Linienmotiv in Bewegung** auf der Startseite. Die Kurven stammen aus der Motivdatei des Corporate Designs (`apps/forge-web/src/ui/motif.ts`). Der Text steht links davon, auf schmalen Bildschirmen darüber.
2. [FEST] **Anhalten:** Ein Schalter hält die Bewegung an, die Wahl bleibt im Browser gespeichert. Bei „Bewegung reduzieren“ im Betriebssystem steht das Motiv von Anfang an still. Außerhalb des Sichtbereichs ruht es, sonst zeichnet es höchstens 30 Bilder je Sekunde.
3. [EMPFEHLUNG] **Startseite:** Der Kopf läuft bis an die Ränder. Darunter stehen Apps, Einträge, Speicher und Betrieb als Leiste, dann die Schnellaktionen als Startfeld.
4. [EMPFEHLUNG] **Hierarchie:** größere Titel und Kartentitel in Georgia, Kennzahlen groß in normaler Stärke, Beschriftungen in normaler Stärke. Haarlinien ersetzen einen Teil der Kästen.
5. [EMPFEHLUNG] **Eckmarke** an Karten und Kacheln; sie wächst beim Zeigen. Der aktive Eintrag der Seitenleiste trägt eine schmale Linie in Flieder statt einer Fläche.
6. [FEST] **Übergänge** nur beim Seitenwechsel und beim Öffnen von Dialogen, höchstens 0,7 Sekunden, nie beim Neuzeichnen derselben Seite und nie bei „Bewegung reduzieren“.

## Folgen

- Der Speicherstatus in der Kopfzeile erscheint erst ab 1500 px Breite; er steht immer auf der Startseite und im Systemzustand.
- [ANNAHME] Der Stromverbrauch der Bewegung auf dem iPhone ist vertretbar; auf dem Gerät ist er nicht gemessen.
