# 00 – Überblick und Einordnung

## 1. Worum es geht

**FORGE** ist eine Fabrik für eigene Software. Anwendungen werden nicht programmiert, sondern als **App-Definition** (versioniertes JSON) beschrieben. Die **FORGE Runtime** interpretiert diese Definition und erzeugt daraus Formulare, Ansichten, Dashboards und Abläufe. **FORGE Studio** ist der visuelle Editor für diese Definitionen. **NEXUS** ist die übergeordnete Plattform, in der Daten, Dokumente und Anwendungen gemeinsam liegen.

Der Leitsatz aus dem Handover ist die oberste Architekturregel **[FEST]**:

> Benutzeroberfläche, Datenbanktechnologie, Synchronisationsinfrastruktur und einzelne Anwendungen sollen austauschbar bleiben. Der persönliche Informationsbestand muss dauerhaft erhalten bleiben.

Daraus folgt eine Rangfolge, die bei jedem Zielkonflikt gilt:

1. **Daten bleiben erhalten und lesbar** (Integrität, offene Formate, Backups).
2. **Definitionen bleiben interpretierbar** (versioniertes Format, Upgrader).
3. **Komponenten bleiben austauschbar** (Ports und Adapter, keine Durchgriffe).
4. **Funktionsumfang**.
5. **Visuelle Effekte**.

## 2. Die zehn Kernentscheidungen

| # | Entscheidung | Status | ADR |
|---|---|---|---|
| 1 | Metadatengetriebene Architektur: Apps sind Daten, nicht Code. | [FEST] | [0001](../adr/0001-metadatengetriebene-architektur.md) |
| 2 | Modularer Monolith als TypeScript-Monorepo mit strikten Paketgrenzen. | [EMPFEHLUNG] | [0002](../adr/0002-modularer-monolith-typescript-monorepo.md) |
| 3 | **Hybrides Datenmodell:** Definitionen in Metadatentabellen, Fachdaten in echten SQLite-Tabellen (`STRICT`). | [EMPFEHLUNG] | [0003](../adr/0003-hybrides-datenmodell.md) |
| 4 | SQLite ist der **primäre operative Speicher**, nicht nur ein Archivformat. | [EMPFEHLUNG] | [0004](../adr/0004-sqlite-als-primaerer-speicher.md) |
| 5 | **Eine SQLite-Datei pro Workspace** (mehrere Apps), Binärdateien daneben in einem Blob-Store. | [EMPFEHLUNG] | [0005](../adr/0005-eine-datenbank-pro-workspace.md) |
| 6 | **Stabile, zufällige IDs** für alle Definitionselemente und UUIDv7 für Datensätze; Anzeigenamen sind davon getrennt. | [EMPFEHLUNG], schwer umkehrbar | [0006](../adr/0006-stabile-ids.md) |
| 7 | Geld und Dezimalzahlen als **skalierte Ganzzahlen**. | [EMPFEHLUNG], schwer umkehrbar | [0007](../adr/0007-geld-und-dezimalzahlen.md) |
| 8 | **Änderungsjournal, Löschmarkierungen und hybride logische Uhr ab Version 0.1**, auch ohne Synchronisation. | [EMPFEHLUNG], schwer nachrüstbar | [0010](../adr/0010-aenderungsjournal-und-sync-vorbereitung.md) |
| 9 | Offizielles **SQLite-WASM mit OPFS (`opfs-sahpool`)** in einem Web Worker; Auslieferung als PWA. | [ANNAHME], Spike S1 | [0011](../adr/0011-sqlite-wasm-und-opfs.md), [0012](../adr/0012-pwa-als-primaere-auslieferung.md) |
| 10 | Synchronisation zunächst **lokal und dateibasiert**; Zielbild ist ein operationsbasierter Sync hinter einer Schnittstelle. Technologie offen. | [OFFEN] bis 0.7 | [0013](../adr/0013-synchronisationsstrategie.md) |

## 3. Abweichungen vom Handover

Die folgenden Punkte weichen bewusst von Formulierungen im Handover ab. Sie müssen vom Anwender bestätigt werden.

| Thema | Handover | Empfehlung | Begründung |
|---|---|---|---|
| SQLite-Zeitpunkt | SQLite erst in 0.2 | **SQLite ab 0.1** | Das Datenmodell ist die am schwersten umkehrbare Entscheidung. Ein MVP auf `localStorage` oder IndexedDB würde eine Wegwerf-Persistenzschicht und eine erzwungene Datenmigration erzeugen. Persistenz-Abstraktion, Backup und Versionierung bleiben in 0.2. |
| Einzelne HTML-Datei | als PoC akzeptabel | **Vite-Projekt als PWA**; Einzeldatei nur als späteres Exportziel | SQLite-WASM mit OPFS braucht einen Worker und eine `.wasm`-Datei. In einer einzelnen HTML-Datei geht das nur mit Umwegen (Base64, Blob-Worker), die im Produktivbetrieb nichts nützen. |
| IDs im Beispiel | lesbare IDs (`vehicles`, `manufacturer`) | Zufällige stabile `id` **plus** lesbarer, änderbarer `key` | Lesbare IDs kollidieren, wenn zwei Geräte offline dieselbe Tabelle anlegen, und verleiten zu Umbenennungen. Der `key` bleibt für Formeln, API und Export lesbar. |
| Beziehungen | ab 0.3 | Datenmodell für Beziehungen **ab 0.1 festgelegt**, UI erst in 0.3 | Das Speicherformat von Referenzen ist schwer umkehrbar. |

## 4. Was bewusst nicht entschieden wird

Diese Fragen bleiben **[OFFEN]**, weil eine Entscheidung heute auf zu wenig Wissen beruhen würde. Für jede ist festgelegt, bis wann sie entschieden sein muss.

| Frage (Handover §16) | Entscheiden bis | Grundlage |
|---|---|---|
| 10, 11: Sync-Technologie und Zusammenführung | vor Beginn von 0.7 | Spike S5 (eigener Op-Log gegen PowerSync und andere), Erfahrung mit dem Journal aus 0.1 bis 0.6 |
| 7: native App-Hülle | vor 0.7 | Spike S2 (iOS-Persistenz), Bedarf an Systemfunktionen |
| 17: Ende-zu-Ende-Verschlüsselung des Syncs | vor 0.7 | Bedrohungsmodell für Server |
| 18: Heimserver oder gemieteter Server | vor 0.7 | Betriebsaufwand, Kosten |
| 15: Umfang des Standalone-Exports | vor 0.9 | Stand der Runtime |
| KI-Anbieter | vor 1.0 | austauschbar per Adapter, keine Festlegung nötig |
| Umfang der Node-RED-Integration ([ADR-0020](../adr/0020-node-red-integration.md)) | vor 0.8 | Server aus 0.7, Aufteilung eingebaute Automationen ↔ Node-RED |

## 5. Architektur in einem Bild

```mermaid
flowchart TB
  subgraph UI["Benutzeroberfläche (austauschbar)"]
    Studio["FORGE Studio<br/>Designer"]
    Runtime["FORGE Runtime<br/>Renderer"]
  end
  subgraph Core["NEXUS Core (UI-frei, reines TypeScript)"]
    Model["Definitionsmodell<br/>Schema · Validierung · Upgrader"]
    Formula["Formula Engine"]
    Commands["Commands · Events · Journal"]
    Planner["Migrationsplaner"]
  end
  subgraph Data["NEXUS Data Engine"]
    Query["Query-Compiler<br/>JSON-AST → SQL"]
    Port["StoragePort"]
  end
  subgraph Adapters["Adapter (austauschbar)"]
    Wasm["SQLite-WASM + OPFS<br/>(Web Worker)"]
    Mem["In-Memory<br/>(Tests)"]
    Native["SQLite nativ<br/>(später, Capacitor/Server)"]
  end
  Vault["NEXUS Vault<br/>Blobs · Backups · Export"]
  Sync["NEXUS Sync Engine<br/>(ab 0.7, hinter SyncPort)"]

  Studio --> Model
  Studio --> Planner
  Runtime --> Commands
  Runtime --> Query
  Commands --> Port
  Planner --> Port
  Query --> Port
  Port --> Wasm
  Port --> Mem
  Port --> Native
  Commands --> Vault
  Commands -. Journal .-> Sync
```

Details: [01 Systemarchitektur](01-systemarchitektur.md).
