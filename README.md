# CUONG OS

Persönliche, langfristig erweiterbare Softwareplattform. **CUONG OS** (intern NEXUS/FORGE, ADR-0052) ist ein metadatengetriebener App-Baukasten: Anwendungen werden als versionierte Definitionen beschrieben und von der Runtime ausgeführt – lokal, offline, mit eigener Datenhoheit. Ausgeliefert wird CUONG OS als **eine einzelne HTML-Datei** (`cuong-os.html`).

**Stand:** Architekturkonzept steht; Phase 1 (Fundament) umgesetzt; Spikes zu SQLite/OPFS auf Apple-Geräten laufen.

| Ordner | Inhalt |
|---|---|
| [`docs/`](docs/README.md) | Architektur, ADRs, Spike-Berichte |
| [`schema/`](schema/forge-app-definition.v1.schema.json) | normatives App-Definitionsformat v1 + Beispiel |
| `packages/foundation` | IDs, UUIDv7, HLC, kanonisches JSON, exakte Dezimalzahlen |
| `packages/ports` | Schnittstellen zu Speicher, Sync, Blobs, KI |
| `packages/field-types` | Feldtypen: Eingabe, Speicherung, Anzeige, Validierung, Konvertierung |
| `packages/definition` | Laden, Hochstufen und Validieren von App-Definitionen |
| `apps/forge-web` | Browser-Hülle → `dist/cuong-os.html` |
| `spikes/` | Wegwerf-Experimente mit Ergebnissen |

```sh
corepack enable          # einmalig: pnpm in der Version aus package.json
pnpm install
pnpm run verify          # komplette Prüfkette wie in CI
pnpm build               # → apps/forge-web/dist/cuong-os.html
```

Regeln für die Weiterentwicklung (Menschen und LLMs): [`AGENTS.md`](AGENTS.md).

## Persönliches CRM

In Nexus über **Neue App → Persönliches CRM → Verwenden** anlegen. Unter **Heute** einen Kontakt hinzufügen, ein Gespräch festhalten oder eine Erinnerung erstellen. Neue Arbeitsbereiche starten ohne Beispiel-App. [Produktentwurf und Lea-Ablauf](docs/produkt/persoenliches-crm.md).

Im **Studio → Beziehungen** lassen sich bestehende Verknüpfungen lösen oder auf ein ausdrücklich zugeordnetes neues Ziel umstellen. **Studio → Tabelle aus CSV importieren** zeigt neue Textspalten und die ersten Datenzeilen zur Prüfung. Beide Änderungen werden mit **Veröffentlichen** wirksam. [Bedienung und Wiederherstellung](docs/README.md#beziehungen-und-csv-im-studio).
