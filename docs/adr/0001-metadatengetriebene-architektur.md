# ADR-0001: Metadatengetriebene Architektur

- **Status:** Akzeptiert
- **Kategorie:** [FEST] (Handover §6)
- **Datum:** 2026-11-28
- **Umkehrkosten:** sehr hoch (Grundprinzip)

## Kontext

FORGE soll beliebige Anwendungen erzeugen, ohne die Runtime für jede Anwendung neu zu programmieren (Handover §1, §6, §11).

## Entscheidung

Eine Anwendung ist eine **App-Definition**: versioniertes JSON nach einem öffentlichen Schema. Die Runtime interpretiert sie. Definitionen enthalten **keinen ausführbaren Code** (kein JavaScript, SQL oder HTML); Logik wird über deklarative Konstrukte und eine eigene, sichere Ausdruckssprache beschrieben. Getrennt werden: Definitionen, Nutzerdaten, Anwendungslogik, Oberfläche, Speicherung, Synchronisation.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Codegenerierung (Definition → Quellcode → Build) | jede Änderung braucht Build; Daten und Code driften auseinander; KI-Änderungen schwer zu prüfen. Bleibt als Exportweg (0.9) möglich. |
| Erweiterung per Plug-in-Code in Definitionen | Sicherheitsrisiko, schwer migrierbar; frühestens nach 1.0 und dann isoliert (z. B. WASM-Sandbox) |

## Konsequenzen

- Der Funktionsumfang einer App ist auf das begrenzt, was die Runtime interpretieren kann. Neue Fähigkeiten entstehen in der Runtime, nicht in Apps.
- Definitionen sind prüfbar, vergleichbar, migrierbar und KI-tauglich.

## Überprüfung

Falls wiederholt Anforderungen auftreten, die sich nicht deklarativ ausdrücken lassen: Sandbox-Erweiterungen in einem eigenen ADR bewerten.
