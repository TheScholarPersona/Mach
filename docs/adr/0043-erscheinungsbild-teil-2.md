# ADR-0043: Erscheinungsbild Teil 2 – Studio, Dashboards, Formulare und Dialoge

- **Status:** Akzeptiert (ergänzt ADR-0039)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** gering (nur Stylesheet und Symbole)

## Kontext

ADR-0039 hat Hülle und Nexus an Studio 3.0 angelehnt; Studio, Dashboards, Formulare und Dialoge erbten bisher nur Farben und Formen (Schritt U2).

## Entscheidung

1. [EMPFEHLUNG] **Dialoge** mit festem Kopf (Titel) und festem Fuß (Aktionen), weichem Hintergrund, auf dem Smartphone als Blatt von unten. Formularabschnitte als Karten mit Oberzeile.
2. [EMPFEHLUNG] **Symbole statt Sonderzeichen** (◧ ▦ ▤ ▥ ▣ ▬) in Reitern, Ansichtsleiste und Studio-Navigation – eigene Strichzeichnungen (ADR-0039).
3. [EMPFEHLUNG] **Dashboards wie das Executive Cockpit:** Kacheltitel als Oberzeile, große Kennzahl, Filterleiste als Karte.
4. [FEST] **Diagrammfarbe Reihe 1 = Violett** (hell `#6a4ee6`, dunkel `#8b70f5`) statt Blau, passend zum Akzent. Die Kategorie-Palette wurde mit dem Palette-Validator neu geprüft
   (hell gegen `#ffffff`, dunkel gegen `#171a22`): Helligkeitsband, Sättigung, Farbfehlsichtigkeit (ΔE ≥ 10) und Normalsicht bestanden; die schon bestehende Kontrastwarnung im hellen Modus
   bleibt durch Beschriftungen und Tabellenansicht abgedeckt. Reihenfolge der Farben unverändert.
5. [EMPFEHLUNG] **Seitenköpfe** mit Oberzeile (System, Arbeitsbereich, HTML-App) wie in 3.0.

## Folgen

- Bedienelemente und ihre Kennungen bleiben unverändert; E2E-Tests laufen ohne Anpassung.
