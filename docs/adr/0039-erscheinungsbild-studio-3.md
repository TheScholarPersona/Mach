# ADR-0039: Erscheinungsbild angelehnt an FORGE Studio 3.0

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Umkehrkosten:** gering (nur Oberfläche: Stylesheet, Hülle, Nexus; Kern und Daten unberührt)

## Kontext

Der Anwender wünscht eine Oberfläche „angelehnt an Forge 3.0“. Studio 3.0 (eigenes Produkt des Anwenders) hat eine feste Seitenleiste mit Bildmarke, Abschnitten und
Symbolen, eine Kopfzeile mit Pfad und globalen Aktionen (Speicherstatus, Backup), eine Startseite mit großem Kopfbereich, Suche, Schnellaktionen und Kennzahl-Kacheln,
dunkle Flächen und Violett als Akzent. FORGE war bisher funktional, aber schlicht (helles Blau, Textnavigation).

## Entscheidung

1. [EMPFEHLUNG] **Bedienkonzept von 3.0 übernehmen, nicht den Code** (vgl. Vergleich, Abschnitt Empfehlung 3): Hülle aus Seitenleiste (Arbeitsbereich, Anwendungen,
   HTML-Apps, System), Kopfzeile (Pfad, Umschalter Daten | Studio, Speicherstatus, Backup) und Inhalt; Nexus mit Kopfbereich, Suche, Schnellaktionen und Kacheln je Tabelle.
2. [EMPFEHLUNG] **Farbwerte als CSS-Variablen**, hell und dunkel nach `prefers-color-scheme` (kein erzwungenes Dunkel – Barrierefreiheit, E2E prüft beide).
   Akzent Violett mit ausreichendem Kontrast (Text ≥ 4,5 : 1 auf den Flächen); Primärschaltflächen mit eigenem, kräftigerem Ton (`--accent-strong`).
3. [FEST] **Symbole als eigene Strichzeichnungen** im Code (`apps/forge-web/src/ui/icons.ts`), per `createElementNS` gezeichnet – keine Symbolschrift, keine externe
   Ressource, kein `innerHTML` (CLAUDE.md Regel 4, ADR-0021). Beschriftungen bleiben Text (Bildschirmleser, Tests).
4. [EMPFEHLUNG] **Schmale Bildschirme:** Navigation als waagerecht scrollbare Leiste statt Spalte; die Seite selbst scrollt nie seitlich (E2E-Prüfung bei 390 px).
5. [ANNAHME] Systemschrift genügt; „Inter“ wird nur genutzt, wenn auf dem Gerät installiert (keine Webschrift wegen Einzeldatei und Größe).

## Folgen

- Bedienelemente behalten ihre `data-role`-Kennungen; die E2E-Tests sprechen „Neue App“ jetzt über `[data-role="new-app"]` an (Beschriftung ohne „+“, das Symbol zeigt es).
- Weitere Seiten (Studio, Dashboards, Formulare) erben Farben und Formen über die Variablen; eigene Feinarbeit dort folgt bei Bedarf in weiteren Schritten.
- Umkehr: Stylesheet und Hülle zurücksetzen; Daten, Schema und Kern sind nicht betroffen.
