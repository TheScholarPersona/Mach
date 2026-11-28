# 01 – Systemarchitektur

## 1. Architekturstil

**[EMPFEHLUNG]** FORGE ist ein **modularer Monolith** im Stil *Ports and Adapters* (hexagonale Architektur):

- Der **Kern** (Definitionsmodell, Formeln, Commands, Migrationsplanung, Query-Kompilierung) ist reines TypeScript ohne Abhängigkeiten zu Browser, UI-Framework oder Datenbanktreiber. Er läuft gleichermaßen im Browser, im Web Worker, in Node.js (Tests, Server, CLI) und später in einer nativen Hülle.
- Alles, was sich ändern kann, steht hinter einer **Schnittstelle (Port)**: Speicher, Synchronisation, Blob-Ablage, KI-Anbieter, Uhr, Zufallsquelle, Benachrichtigungen.
- Konkrete Technologien sind **Adapter** (SQLite-WASM, In-Memory, später nativ oder serverseitig).
- Es gibt **einen Prozess** und ein Deployment-Artefakt. Microservices sind ausdrücklich nicht vorgesehen (Handover §14) **[FEST]**.

## 2. Schichten und Abhängigkeitsregeln

```
  ┌───────────────────────────────────────────────────────────────┐
  │  apps/forge-web   (Shell, Routing, Single-File-Build)          │
  ├──────────────────────────────┬────────────────────────────────┤
  │  studio-ui (Designer)        │  runtime-ui (Renderer)         │  UI-Schicht
  ├──────────────────────────────┴────────────────────────────────┤
  │  ui-kit (Design-Tokens, Komponenten, a11y)                     │
  ├───────────────────────────────────────────────────────────────┤
  │  app-service  (Anwendungsfälle: Commands, Queries, Publish)    │  Anwendungsschicht
  ├───────────────┬───────────────┬───────────────┬───────────────┤
  │  definition   │  formula      │  data-engine  │  vault        │  Kern
  │  (Modell,     │  (Parser,     │  (Query-AST,  │  (Blobs,      │
  │  Schema,      │  Typprüfung,  │  SQL-Gen.,    │  Backup,      │
  │  Upgrader)    │  Interpreter) │  Migration)   │  Export)      │
  ├───────────────┴───────────────┴───────┬───────┴───────────────┤
  │  ports: StoragePort · BlobPort · SyncPort · ClockPort · AIPort │
  ├────────────────────────────────────────┴──────────────────────┤
  │  adapter-sqlite-wasm · adapter-memory · (adapter-sqlite-node)  │  Adapter
  └───────────────────────────────────────────────────────────────┘
```

**Regeln [EMPFEHLUNG], durch Lint (dependency-cruiser oder ESLint-Boundaries) erzwungen:**

1. Abhängigkeiten zeigen nur nach unten.
2. Kernpakete importieren **weder** UI-Framework **noch** Browser-APIs (`window`, `document`, `indexedDB`, `navigator`).
3. Nur Adapterpakete kennen konkrete Technologien.
4. UI-Pakete schreiben **niemals SQL** und greifen nie direkt auf den Speicher zu. Lesen geschieht über Queries (JSON-AST), Schreiben über Commands.
5. Studio und Runtime teilen sich das Definitionsmodell, aber nicht ihre Komponenten. Die Runtime kann ohne Studio ausgeliefert werden (Standalone-Export, Handover §10).

## 3. Abbildung der Projektstruktur aus dem Handover

| Handover-Begriff | Umsetzung | Pakete |
|---|---|---|
| NEXUS | Workspace: Container für Apps, Daten, Dokumente, Einstellungen. Eine Workspace-Datenbank. | `apps/forge-web`, `app-service` |
| FORGE Studio | Designer für Definitionen; arbeitet immer auf einem **Entwurf** (Draft). | `studio-ui` |
| FORGE Runtime | Interpretiert eine **veröffentlichte** Definitionsrevision. Kann Strukturen nicht verändern. | `runtime-ui` |
| NEXUS Core | Definitionsmodell, Validierung, Commands, Events, Formeln. | `definition`, `formula`, `app-service` |
| NEXUS Data Engine | Query-Compiler, DDL-Generator, Migrationsplaner und -ausführung, Integritätsprüfung. | `data-engine` |
| NEXUS Sync Engine | `SyncPort` ab 0.1 definiert, Implementierung ab 0.7. | `sync` (später) |
| NEXUS Vault | Blob-Store, Backups, Exporte, Archiv. | `vault` |

## 4. Laufzeitsicht im Browser

```mermaid
flowchart LR
  subgraph Main["Haupt-Thread"]
    UI["UI (Studio/Runtime)"]
    SVC["app-service<br/>(Fassade)"]
  end
  subgraph Worker["Dedicated Web Worker"]
    DE["data-engine"]
    SQL["SQLite-WASM<br/>VFS opfs-sahpool"]
  end
  OPFS[("OPFS<br/>workspace.sqlite<br/>blobs/…")]
  SW["optional: Service Worker sw.js<br/>(Offline-Cache von forge.html)"]

  UI --> SVC
  SVC -- "RPC (postMessage)<br/>Commands / Queries" --> DE
  DE --> SQL --> OPFS
  SW -. App-Shell, WASM .-> UI
```

- **[FEST]** Die gesamte Anwendung wird als eine Datei `forge.html` ausgeliefert; der Worker wird daraus per Blob-URL gestartet, SQLite-WASM ist eingebettet ([ADR-0021](../adr/0021-single-file-build.md)).
- **[EMPFEHLUNG]** Die Datenbank läuft vollständig in einem Dedicated Worker. Der Haupt-Thread blockiert nie auf I/O.
- Die Schnittstelle zwischen Haupt-Thread und Worker ist ein schmales, serialisierbares RPC-Protokoll (Commands, Queries, Events). Dasselbe Protokoll kann später über HTTP/WebSocket zu einem Server oder über eine native Bridge laufen. Dadurch ist Sync-Variante A (zentraler Server) ohne Änderung der UI möglich.
- **Mehrere Tabs:** `opfs-sahpool` erlaubt nur eine Verbindung gleichzeitig **[ANNAHME]**. Ein Tab wird per Web Locks API zum *Leader*, der den Worker besitzt; andere Tabs verbinden sich über `BroadcastChannel` mit ihm oder zeigen einen Hinweis. Für 0.1 genügt der Hinweis (Spike S3).

## 5. Zentrale Abläufe

### 5.1 Datensatz speichern (Runtime)

1. Das Formular erzeugt einen Command `record.update { tableId, recordId, patch, expectedVersion }`.
2. `app-service` validiert den Patch gegen die aktive Definitionsrevision (Typen, Pflichtfelder, Regeln).
3. `data-engine` führt **in einer Transaktion** aus: `UPDATE` der Fachtabelle, Eintrag in `_forge_journal`, Aktualisierung von `_updated_at` und `_hlc`.
4. Nach dem Commit werden Domain-Events veröffentlicht (`record.updated`). Abonnenten sind Ansichten, später Automationen und Sync.
5. Bei einem Versionskonflikt (`expectedVersion` passt nicht) wird der Command abgelehnt und die UI zeigt den aktuellen Stand.

### 5.2 Struktur ändern (Studio → Publish)

1. Studio bearbeitet einen **Entwurf** der Definition. Entwürfe ändern keine Fachdaten.
2. „Veröffentlichen" berechnet den **Diff** zwischen aktiver Revision und Entwurf.
3. Der **Migrationsplaner** erzeugt daraus einen **Migrationsplan** mit Schritten und einer Einstufung: `sicher`, `verlustbehaftet` oder `destruktiv`. Bei verlustbehafteten Typänderungen zeigt er eine Vorschau der betroffenen Datensätze.
4. Destruktive Schritte erfordern eine ausdrückliche Bestätigung **[FEST]** (Handover §5.10, §7).
5. Vor der Ausführung wird automatisch ein lokaler Snapshot angelegt.
6. Plan und neue Revision werden in **einer Transaktion** angewendet. Schlägt ein Schritt fehl, bleibt alles beim alten Stand.

Details: [08 Migrationen](08-migrationen.md).

### 5.3 Betriebsarten (Handover §10)

| Modus | Darf | Darf nicht | Umsetzung |
|---|---|---|---|
| Studio | Entwürfe bearbeiten, veröffentlichen | – | Rolle `designer` im Workspace |
| Runtime | Daten lesen und schreiben, Ansichten persönlich anpassen (Spaltenbreite, Filter) | Tabellen, Felder, Formulare ändern | Rolle `user`; Strukturcommands werden im `app-service` abgelehnt, nicht nur in der UI ausgeblendet |
| Standalone | eine exportierte App nutzen | Studio | Runtime-Build ohne `studio-ui` plus eingebettete Definition (ab 0.9) |

## 6. Querschnittsthemen

| Thema | Lösung | Status |
|---|---|---|
| Fehlerbehandlung | Typisierte Ergebnisobjekte (`Result<T, ForgeError>`) im Kern; Fehlercodes stabil und dokumentiert | [EMPFEHLUNG] |
| Internationalisierung | Deutsch als Startsprache, alle UI-Texte über Schlüssel; Labels in Definitionen optional mehrsprachig (`{ "de": "…", "en": "…" }`) ab Format v2 | [EMPFEHLUNG] |
| Zeit | Alle Zeitstempel UTC, ISO 8601; Uhr über `ClockPort` (testbar) | [EMPFEHLUNG] |
| Logging | Strukturiertes Log im Worker, lokal begrenzt, exportierbar; keine Telemetrie an Dritte | [EMPFEHLUNG] |
| Barrierefreiheit | WCAG 2.2 AA als Ziel; Tastatursteuerung für alle Studio-Funktionen | [FEST] (Handover §12), Zielniveau [EMPFEHLUNG] |
| Theming | Design-Tokens als CSS Custom Properties; Hell/Dunkel über `prefers-color-scheme` plus manuelle Wahl | [FEST] |
