# ADR-0002: Modularer Monolith als TypeScript-Monorepo

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Monolith selbst: [FEST], Handover §14)
- **Datum:** 2026-11-28
- **Umkehrkosten:** mittel

## Kontext

Langlebigkeit, Austauschbarkeit von Komponenten, wenige Abhängigkeiten, Weiterentwicklung durch LLMs, Betrieb im Browser, in Node und ggf. nativ.

## Entscheidung

- Ein Repository, pnpm-Workspaces, TypeScript `strict`, ES-Module, Vite für die Web-App.
- Pakete nach [05](../architecture/05-module-und-schnittstellen.md); Abhängigkeitsregeln werden in CI erzwungen.
- Hexagonale Architektur: Kern ohne Browser- und UI-Abhängigkeiten, Technologien als Adapter hinter Ports.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Ein einziges Paket | Grenzen erodieren, besonders bei Arbeit durch verschiedene LLMs |
| Microservices | ausdrücklich ausgeschlossen; unnötiger Betrieb |
| Reines JavaScript | weniger Sicherheit bei Refactorings; Typen dienen als Dokumentation für Menschen und LLMs |

## Konsequenzen

Etwas mehr Aufwand für die Paketstruktur; dafür überprüfbare Grenzen und gezielte Austauschbarkeit.
