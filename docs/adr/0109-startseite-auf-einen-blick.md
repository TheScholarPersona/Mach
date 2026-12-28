# ADR-0109: Startseite auf einen Blick, dichtere Navigation

- **Status:** Akzeptiert (ergänzt ADR-0085 und ADR-0107)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-28
- **Umkehrkosten:** gering (Stylesheet, `dueGroups` in `packages/view-model`)

## Kontext

Der Anwender wünscht eine Oberfläche, die sich an beliebten Projekten und Vorlagen orientiert.
Ausgewertet wurden frei verfügbare Quellen:

- Tabler 1.8.6 (MIT): Leerzustände bestehen aus Überschrift, Erklärung und Handlung statt aus einem Satz.
- Primer Primitives 11.10.1 (MIT, Gestaltungswerte von GitHub): Bedienelemente sind 28, 32 oder 40 px hoch.
- Suchtreffer zu Gestaltungsmustern für Dashboards, nur die Auszüge: Kacheln verschiedener Größe helfen nur, wenn die Größe etwas bedeutet; Zurückhaltung wirkt hochwertiger als weitere Elemente.

Behance, Linear und Vercel waren aus der Entwicklungsumgebung nicht abrufbar; von dort stammen keine Angaben.

Mit einem großen Testbestand war die Startseite bei 1440 px Breite rund 18.900 px lang, weil „Fällig“ bis zu 200 Einträge ausschrieb.

## Entscheidung

1. [EMPFEHLUNG] **Fällig** zeigt je Gruppe (überfällig, heute, bald) die ersten sechs Einträge und die Gesamtzahl. „Alle in den Aufgaben zeigen“ führt zur vollständigen Liste. Ein einzelner überzähliger Eintrag wird gezeigt statt angekündigt. Ist schon die Abfrage begrenzt, steht hinter der Zahl ein Pluszeichen.
2. [EMPFEHLUNG] **Apps** stehen als Zahlenliste in zwei Spalten: links der Name der Tabelle, rechts die Anzahl, rechtsbündig mit gleich breiten Ziffern.
3. [EMPFEHLUNG] **Reiter** einer App brechen ab 761 px Breite um. Kein Reiter ist mehr am Rand verborgen. Auf dem iPhone lassen sie sich weiter schieben.
4. [EMPFEHLUNG] **Navigation** ist mit der Maus dichter (34 px je Zeile). Bei Bedienung mit dem Finger bleiben die größeren Flächen.
5. [EMPFEHLUNG] **Leerzustände** sind ein eigenes Blatt mit Überschrift und Handlung, linksbündig.
6. [EMPFEHLUNG] **Graph:** Die Fläche neben dem Graph ist immer da und sagt ohne Auswahl, was ein Klick bewirkt. Der Graph springt beim Auswählen dadurch nicht mehr.

## Folgen

- Die Markenregeln (Farben, Schriften, gerade Ecken, keine Schatten und Verläufe) gelten unverändert. Muster aus Vorlagen, die ihnen widersprechen, wurden nicht übernommen.
- Die Reihenfolge der Karten bleibt wählbar (ADR-0085).
