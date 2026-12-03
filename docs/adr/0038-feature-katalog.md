# ADR-0038: Geprüfter Feature-Katalog (YAML, Nachweise aus Vitest und E2E)

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Umkehrkosten:** gering (Werkzeug und Daten liegen außerhalb der App)

## Kontext

Der Anwender möchte einen Feature-Katalog nach einem vorgegebenen Leitfaden (für Python/Spring Boot geschrieben): eine geprüfte Übersicht aller Funktionen,
in der jedes Feature durch bestandene Tests mit fachlicher Zusicherung nachgewiesen ist. Entscheidungen des Anwenders (2026-12-01): Bedienwege Oberfläche, Studio,
Dienst-API und Dateien; Nachweise aus Vitest **und** E2E; Vergleich mit FORGE Studio 3.0, der die Paritätsliste ablösen soll.

## Entscheidung

1. [FEST] **YAML unter `catalog/` ist die einzige Quelle**; Ansicht und JSON werden erzeugt. Die App bleibt unverändert (keine Annotationen im Produktivcode).
2. [EMPFEHLUNG] **Übertragung auf TypeScript:** Bestandteile werden statisch über den TypeScript-AST erkannt (`ForgeApi`-Methoden, Commands, Ereignisse, Seiten) – sie sind
   der Bedienweg „Dienst-API“, den später auch Server und Node-RED nutzen. Testkörper werden über den AST ermittelt (Vitest: `it('Titel', …)`; E2E: die Prüfung samt
   der Schritte seit der vorigen Prüfung).
3. [EMPFEHLUNG] **E2E als Nachweis:** Das E2E-Skript protokolliert jede Prüfung und schreibt `reports/e2e-junit.xml` (Testname = Meldung ohne Farbschema; bestanden nur,
   wenn hell **und** dunkel bestanden). Vitest schreibt `reports/vitest-junit.xml`.
4. [EMPFEHLUNG] **Prüfregeln** wie im Leitfaden (Abschnitt 5.1), u. a. Nachweis je Kriterium, keine reinen Statusprüfungen, Fehlercode als Zusicherung, übersprungen ≠ bestanden;
   Fehler brechen `pnpm run verify` ab. Werkzeug in `tools/feature-catalog/` (Node, ESM), Tests in `tools/feature-catalog/test/` – zugleich Nachweise für den Bereich „katalog“.
5. [EMPFEHLUNG] **Neue Entwicklungsabhängigkeit `yaml@2.9.1`** (ISC, keine Abhängigkeiten, aktiv gepflegt; nur im Werkzeug, nicht in `forge.html`).
   Alternativen: eigenes YAML-Lesen (fehleranfällig), JSON statt YAML (schlechter von Hand zu pflegen, widerspricht dem Leitfaden).

## Folgen

- Schrittweiser Aufbau: Pilot „Wissen“ und „Katalog“ katalogisiert; die übrigen Bereiche folgen. Solange sie `offen` sind, melden nicht zugeordnete Bestandteile nur Hinweise.
- Umbenannte Tests oder E2E-Meldungen brechen Nachweise (`UNKNOWN_TEST`) – gewollt, damit der Katalog nicht veraltet.
- Die Paritätsliste (`docs/paritaet-studio-3.0.md`) bleibt bis zur vollständigen Einstufung bestehen.
