# ADR-0015: UI-Technologie

- **Status:** Vorläufig
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel (nur UI-Pakete betroffen)

## Entscheidung

- React + TypeScript für `ui-kit`, `runtime-ui`, `studio-ui`.
- Headless-Bibliotheken statt Komponentensuiten (`@tanstack/table`, `@tanstack/virtual`); eigenes Designsystem mit CSS Custom Properties, kein CSS-Framework zwingend.
- Der Kern ist frameworkfrei (Lint-Regel). Die UI spricht nur über `rpc` mit dem Kern.

## Begründung

Studio-Designer (Drag & Drop, Grids, Dialoge, Barrierefreiheit) sind mit Vanilla-TS sehr aufwendig. React hat das größte Ökosystem und die höchste Vertrautheit bei LLMs, was die geforderte Weiterentwicklung durch andere Modelle erleichtert.

## Alternativen

| Alternative | Bewertung |
|---|---|
| Svelte 5 | gute Wahl, kleinere Bundles; geringeres Ökosystem für komplexe Designer |
| SolidJS | sehr schnell, kleineres Ökosystem |
| Web Components/Lit | sehr langlebig, aber hoher Eigenaufwand für komplexe Interaktionen |
| Preact | als Drop-in später möglich, falls Bundle-Größe kritisch wird |

## Überprüfung

Vor Beginn von Phase 4 (UI). Bis dahin sind keine UI-Pakete betroffen.
