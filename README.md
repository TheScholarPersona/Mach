# NEXUS / FORGE

Persönliche, langfristig erweiterbare Softwareplattform. **FORGE** ist ein metadatengetriebener App-Baukasten: Anwendungen werden als versionierte Definitionen beschrieben und von der FORGE Runtime ausgeführt – lokal, offline, mit eigener Datenhoheit. Ausgeliefert wird FORGE als **eine einzelne HTML-Datei** (`forge.html`).

**Stand:** Architekturkonzept steht; Phase 1 (Fundament) umgesetzt; Spikes zu SQLite/OPFS auf Apple-Geräten laufen.

| Ordner | Inhalt |
|---|---|
| [`docs/`](docs/README.md) | Architektur, ADRs, Spike-Berichte |
| [`schema/`](schema/forge-app-definition.v1.schema.json) | normatives App-Definitionsformat v1 + Beispiel |
| `packages/foundation` | IDs, UUIDv7, HLC, kanonisches JSON, exakte Dezimalzahlen |
| `packages/ports` | Schnittstellen zu Speicher, Sync, Blobs, KI |
| `packages/field-types` | Feldtypen: Eingabe, Speicherung, Anzeige, Validierung, Konvertierung |
| `packages/definition` | Laden, Hochstufen und Validieren von App-Definitionen |
| `apps/forge-web` | Browser-Hülle → `dist/forge.html` |
| `spikes/` | Wegwerf-Experimente mit Ergebnissen |

```sh
corepack enable          # einmalig: pnpm in der Version aus package.json
pnpm install
pnpm run verify          # komplette Prüfkette wie in CI
pnpm build               # → apps/forge-web/dist/forge.html
```

Regeln für die Weiterentwicklung (Menschen und LLMs): [`AGENTS.md`](AGENTS.md).
