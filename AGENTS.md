# Regeln für die Weiterentwicklung (Menschen und LLMs)

Dieses Repository enthält NEXUS/FORGE, angezeigt als **CUONG OS** (ADR-0052: Anzeigename umbenannt, technische Bezeichner wie `forge.*`-Formate, `window.forge` und `@forge/*` bleiben; die ausgelieferte Datei heißt `cuong-os.html`, ADR-0053). Vor jeder Änderung lesen: [`docs/README.md`](docs/README.md) und [`docs/architecture/00-ueberblick.md`](docs/architecture/00-ueberblick.md).

**Einstieg für jede Aufgabe:** [`docs/CONTEXT.md`](docs/CONTEXT.md) sagt, welcher Ablauf und welche Dokumente zuständig sind. Code-Änderungen folgen dem Workflow [„Funktionsschritt“](docs/workflows/funktionsschritt/CONTEXT.md) (ADR-0074). Wiederkehrende Fehler gehören in [`docs/feedback/`](docs/feedback/README.md).

1. **Architekturentscheidungen nur über ADRs** (`docs/adr/`). Bestehende ADRs nicht umschreiben, sondern ersetzen.
2. **Aussagen kennzeichnen:** [FEST], [EMPFEHLUNG], [ANNAHME], [OFFEN].
3. **Kern bleibt frei von UI und Browser-APIs.** UI schreibt kein SQL. SQL entsteht nur in `packages/data-engine`.
4. **Kein `eval`, `new Function`, `innerHTML` mit Daten.** Keine Zugangsdaten oder API-Schlüssel im Repository.
5. **IDs sind unveränderlich.** Physische Namen nur aus IDs ableiten, nie aus Labels oder Keys.
6. **Geld und Dezimalzahlen nie als Gleitkomma speichern.**
7. **Jede Datenänderung** läuft über einen Command in einer Transaktion und schreibt ins Journal.
8. **Veröffentlichte Migrationen, Upgrader und Test-Fixtures werden nie geändert oder gelöscht.**
9. Das JSON-Schema unter `schema/` ist normativ. Widersprüche zur Prosa sind Fehler.
10. **Der Build erzeugt eine einzelne Datei `cuong-os.html`** ohne externe Ressourcen (ADR-0021, Dateiname ADR-0053). Keine Änderung darf das brechen; CI prüft es.
11. Neue Abhängigkeiten brauchen eine Begründung (Lizenz, Größe, Wartung).
12. **Vor jedem Commit `pnpm run verify`** (Validator aktuell, Lint, Paketgrenzen, Übersetzung, Dokumentation, Typen, Tests, Build, Single-File, E2E). Neue Pakete in `tools/check-boundaries.mjs` und Dokument 05 eintragen.
13. Schemaänderung (`schema/`) → `pnpm gen` ausführen und den generierten Validator mit committen (ADR-0022).
