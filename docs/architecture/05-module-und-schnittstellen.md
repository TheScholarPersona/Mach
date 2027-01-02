# 05 – Modulstruktur und Schnittstellen

## 1. Repository-Layout [EMPFEHLUNG]

pnpm-Workspaces, TypeScript `strict` (inkl. `noUncheckedIndexedAccess`), ES-Module, Vite für die Web-App. Bibliothekspakete werden **nicht separat gebaut**: `exports` zeigt auf `src/index.ts`, Vite und Vitest übersetzen direkt. Jedes Paket hat eine `index.ts` als einzige öffentliche Schnittstelle; tiefe Importe (`@forge/definition/src/…`) sind per Lint verboten.

```
forge/
├─ apps/
│  ├─ forge-web/ (@forge/web)                 Shell: Routing, Bootstrapping, Worker-Start; Single-File-Build → dist/forge.html (+ optional sw.js)
│  ├─ forge-server/ (@forge/server)           Anwendungsserver (ADR-0113, ADR-0115): Anmeldung, RPC über HTTP, tägliches Backup, Mitteilungen und Apple-Abgleich ohne offene Seite → dist/cuong-os-server.mjs
│  └─ forge-cli/                 (ab 0.2) Node-CLI: validate, export, import, backup verify, integrity
├─ packages/
│  ├─ foundation/                Result, IDs, UUIDv7, HLC, kanonisches JSON + SHA-256, exakte Dezimalzahlen – keine Abhängigkeiten außer @noble/hashes
│  ├─ definition/                Typen, JSON-Schema (vorkompilierter Validator, ADR-0022), Validierung (3 Stufen), Upgrader, Diff, ID-Remapping, Kanonisierung
│  ├─ field-types/               Registry der Feldtypen: Codec (UI ↔ kanonisch ↔ SQL), Validierung, Formatierung, Konvertierungsmatrix
│  ├─ formula/                   Lexer, Pratt-Parser, Druck (AST → Text), Typprüfung, Interpreter ohne eval, Funktionsbibliothek; abhängig nur von foundation, field-types, definition (Stufe B)
│  ├─ data-engine/               Query-AST → SQL, DDL-Generator, Migrationsplaner und -ausführung, Integritätsprüfung, Journal
│  ├─ app-service/               Anwendungsfälle: Commands, Queries, Publish, Undo, Events; Rechteprüfung Studio/Runtime
│  ├─ vault/                     Blob-Store-Logik, Backup-Paket, Export/Import (JSON/CSV/Markdown), Prüfsummen, Verschlüsselung (age-encryption, ADR-0029)
│  ├─ ports/                     reine Interfaces: StoragePort, BlobPort, SyncPort, ClockPort, RandomPort, AIPort, NotifierPort
│  ├─ rpc/                       serialisierbares Protokoll Oberfläche ↔ Kern, Verdrahtung des Kerns (`createForgeCore`) und Übertragungsformat für HTTP; genutzt von Worker und Server (ADR-0113)
│  ├─ adapter-sqlite-wasm/       StoragePort auf SQLite-WASM: Node (Tests, im Speicher) und Browser (Worker, OPFS ab Phase 3)
│  ├─ adapter-node/              StoragePort auf `node:sqlite`, Dateien und Schnappschüsse im Dateisystem; für den Anwendungsserver (ADR-0113)
│  ├─ studio-core/               Reine Operationen auf Definitionsentwürfen (Tabellen/Felder/Auswahl anlegen, ändern, archivieren, löschen inkl. Verweisbereinigung); ohne DOM, property-getestet
│  ├─ view-model/                Reine Ansichtslogik der Runtime (ohne DOM): Abfrage aus gespeicherter Ansicht, Kanban-Spalten, Kalenderraster, Zeitleiste (Stufe C); Maße, Licht, Sonne und Mond der Skyline (ADR-0116)
│  ├─ ui-kit/                    Design-Tokens, Grundkomponenten, Tastaturbedienung, a11y
│  ├─ runtime-ui/                Renderer: Formular, Tabellenansicht, Detailansicht, Navigation
│  ├─ studio-ui/                 Designer: Tabellen/Felder, Formulare, Ansichten, Publish-Dialog mit Migrationsplan
│  ├─ ai-generator/              (1.0) Prompt → Definitionsentwurf über AIPort; nur Entwürfe, nie direkt aktiv
│  └─ node-red-contrib-forge/    (0.7/0.8) Node-RED-Knoten, nutzt nur die öffentliche Integrations-API (ADR-0020)
├─ tools/                        Build-Plugin Single-File, Prüfskripte (Paketgrenzen, Single-File)
├─ schema/                       normative JSON-Schemas + Beispiele
├─ docs/                         Architektur, ADRs, Spikes
└─ tests/
   ├─ e2e/                       Playwright (Chromium, WebKit)
   └─ fixtures/                  Definitionen und Datenbanken aller veröffentlichten Formatversionen
```

## 2. Abhängigkeitsmatrix

Erlaubte Importe (✓). Alles andere ist verboten und wird in CI geprüft.

`@forge/foundation` darf von allen Paketen importiert werden und importiert selbst kein `@forge`-Paket (in der Tabelle nicht aufgeführt). Die Matrix wird von `tools/check-boundaries.mjs` in CI erzwungen.

| von ↓ / nach → | ports | definition | field-types | formula | data-engine | app-service | vault | rpc | ui-kit | adapter-* |
|---|---|---|---|---|---|---|---|---|---|---|
| definition | | | ✓ | | | | | | | |
| field-types | | | | | | | | | | |
| formula | | ✓ | ✓ | | | | | | | |
| data-engine | ✓ | ✓ | ✓ | ✓ | | | | | | |
| vault | ✓ | ✓ | ✓ | | ✓ (nur Lesefunktionen für Export; SQL bleibt in data-engine) | | | | | |
| app-service | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | | | |
| studio-core | | ✓ | ✓ | ✓ (Parser, Druck, Prüfung) | | | | | | |
| view-model | | ✓ | ✓ | | | | | | | |
| adapter-* | ✓ | | | | ✓ (nur Typen) | | | | | |
| runtime-ui / studio-ui | | ✓ | ✓ | ✓ (nur Anzeige/Parser) | | | | ✓ | ✓ | |
| rpc | ✓ | ✓ | | | ✓ | ✓ | ✓ | | | |
| forge-server | ✓ | | | | | ✓ (nur Regeln und Wortlaut der Mitteilungen) | ✓ | ✓ | | ✓ (nur adapter-node) |
| forge-web | alle | | | | | | | | | ✓ |

Zusätzlich darf `app-service` das reine Paket `view-model` importieren (Markdown und Wiki-Verweise, Stufe G1, [ADR-0030](../adr/0030-wiki-markdown.md)); `view-model` selbst bleibt ohne Abhängigkeit zu `app-service` (kein Zyklus).

Wichtig: Die UI importiert `app-service` **nicht direkt**, sondern spricht über `rpc` mit ihm. Dadurch ist es ohne Codeänderung möglich, `app-service` im Worker, in einer nativen Hülle oder auf einem Server laufen zu lassen.

## 3. Zentrale Schnittstellen

Die folgenden Signaturen sind die **vorläufigen Verträge** [EMPFEHLUNG]. Sie werden in 0.1 als TypeScript-Code im Paket `ports` bzw. `app-service` angelegt.

### 3.1 StoragePort (Data Engine ↔ Speicher)

```ts
export interface StoragePort {
  open(opts: { workspaceId: string; create?: boolean }): Promise<void>;
  close(): Promise<void>;

  /** Führt fn in genau einer Transaktion aus. Wirft fn, wird zurückgerollt. */
  transaction<T>(fn: (tx: SqlTx) => Promise<T>, mode?: 'read' | 'write'): Promise<T>;

  /** Konsistenter Schnappschuss der gesamten Datenbank als Bytes (z. B. VACUUM INTO bzw. sqlite3_serialize). */
  snapshot(): Promise<Uint8Array>;
  /** Ersetzt die Datenbank durch einen Schnappschuss. Nur über den Restore-Ablauf aufrufen. */
  restore(bytes: Uint8Array): Promise<void>;

  info(): Promise<{ engine: string; version: string; vfs?: string; persistent: boolean; sizeBytes: number }>;
}

export interface SqlTx {
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  all<R = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): Promise<R[]>;
}
export type SqlValue = string | number | bigint | Uint8Array | null;
```

SQL-Strings entstehen **ausschließlich** in `data-engine`. Der Port ist bewusst SQL-basiert, damit Adapter dünn bleiben; die SQL-Teilmenge ist auf SQLite ≥ 3.45 festgelegt.

### 3.2 app-service (UI ↔ Kern, über RPC)

```ts
export interface ForgeService {
  // Workspace und Apps
  listApps(): Promise<AppSummary[]>;
  getDefinition(appId: AppId, which?: 'active' | 'draft' | number): Promise<AppDefinition>;

  // Studio
  saveDraft(appId: AppId, draft: AppDefinition): Promise<ValidationReport>;
  planPublish(appId: AppId): Promise<MigrationPlan>;
  publish(appId: AppId, planId: string, confirmations: ConfirmedStep[]): Promise<PublishResult>;

  // Runtime – Lesen
  query(appId: AppId, q: QuerySpec): Promise<QueryResult>;
  getRecord(appId: AppId, tableId: TableId, recordId: RecordId): Promise<RecordData | null>;

  // Runtime – Schreiben (jeder Aufruf = ein Command = eine Transaktion)
  execute(cmd: Command): Promise<CommandResult>;
  undo(txId: string): Promise<CommandResult>;

  // Vault
  exportWorkspace(opts: ExportOptions): Promise<ExportHandle>;
  importPackage(handle: ImportHandle, opts: ImportOptions): Promise<ImportReport>;
  createBackup(opts: BackupOptions): Promise<BackupHandle>;
  verifyBackup(handle: ImportHandle): Promise<BackupVerification>;

  // Diagnose
  checkIntegrity(): Promise<IntegrityReport>;

  // Ereignisse
  subscribe(filter: EventFilter, onEvent: (e: DomainEvent) => void): Unsubscribe;
}

export type Command =
  | { type: 'record.create';  appId: AppId; tableId: TableId; values: FieldValues; clientOpId: string }
  | { type: 'record.update';  appId: AppId; tableId: TableId; recordId: RecordId; patch: FieldValues; expectedVersion: number; clientOpId: string }
  | { type: 'record.delete';  appId: AppId; tableId: TableId; recordId: RecordId; clientOpId: string }   // Papierkorb
  | { type: 'record.restore'; appId: AppId; tableId: TableId; recordId: RecordId; clientOpId: string }
  | { type: 'record.purge';   appId: AppId; tableId: TableId; recordIds: RecordId[]; confirmation: string; clientOpId: string };
```

`clientOpId` macht Commands **idempotent**: Wird derselbe Command zweimal geschickt (z. B. nach Verbindungsabbruch), wird er nur einmal ausgeführt. Das ist für die spätere Synchronisation und für den Server-Modus wichtig.

### 3.2a Umsetzung `@forge/app-service` (Stand 2026-11-29)

Abweichend vom Entwurf oben ist der Dienst zweistufig: `new ForgeService(workspace, options)` hält Modelle und Ereignisse; `service.session({ actor, role, origin })` liefert die Sicht **einer Verbindung**. Rolle und Akteur stammen aus der Sitzung, nie aus dem Command (ADR-0020).

| Bereich | Methoden | Regeln |
|---|---|---|
| Lesen | `listApps`, `getDefinition(appId, 'active' \| 'draft')`, `query`, `getRecord` | – |
| Schreiben | `execute(command)` mit `record.create/update/delete/restore/purge` | Pflichtfelder (beim Anlegen alle, beim Ändern nur geänderte), Regeln, Standardwerte; `clientOpId` macht Commands idempotent (auch bei gleichzeitigen Aufrufen); endgültiges Löschen nur mit `confirm: 'purge'` |
| Rückgängig | `undo(txId)`, `recentTransactions` | Umkehrung als neue Transaktion; Konflikt, wenn der Datensatz seitdem geändert wurde, außer durch eine Automation, die auf genau diese Transaktion reagiert hat (ADR-0116): deren Ergänzung am selben Datensatz wird mit zurückgenommen; Strukturänderungen und endgültiges Löschen sind nicht rückgängig zu machen |
| Studio | `saveDraft`, `discardDraft`, `planPublish`, `publish`, `installApp` | nur Rolle `designer`; Entwürfe dürfen unvollständig sein; Veröffentlichen entfernt den Entwurf in derselben Transaktion |
| Backup | `createBackup`, `verifyBackup`, `restoreVerified`, `exportCsv`, `settings` | Wiederherstellen nur `designer`, erzeugt vorher ein Backup des aktuellen Stands |
| Diagnose | `checkIntegrity`, `storageInfo` | SQLite-Integrität, Fremdschlüssel, Definition ↔ Spalten, leere Pflichtfelder |
| Ereignisse | `service.subscribe(filter, cb)` | nach dem Commit, aus dem Journal abgeleitet; fehlerhafte Abonnenten stören nichts |

### 3.3 Migrationsplan

```ts
export interface MigrationPlan {
  id: string;
  appId: AppId;
  fromRevision: number | null;
  toRevision: number;
  steps: MigrationStep[];
  severity: 'safe' | 'lossy' | 'destructive';   // Maximum aller Schritte
  warnings: Warning[];
  definitionHash: string;                        // Plan gilt nur für genau diesen Entwurf
}

export type MigrationStep =
  | { op: 'create_table'; tableId: TableId; severity: 'safe' }
  | { op: 'add_field'; tableId: TableId; fieldId: FieldId; backfill?: unknown; severity: 'safe' }
  | { op: 'relabel'; target: string; severity: 'safe' }                       // kein DDL
  | { op: 'archive_field'; tableId: TableId; fieldId: FieldId; severity: 'safe' } // Spalte bleibt
  | { op: 'change_type'; tableId: TableId; fieldId: FieldId; from: FieldType; to: FieldType;
      affectedRows: number; lossyRows: number; sample: LossSample[]; severity: 'safe' | 'lossy' }
  | { op: 'add_index' | 'drop_index'; indexId: string; severity: 'safe' }
  | { op: 'add_unique'; fieldId: FieldId; conflicts: number; severity: 'safe' } // scheitert bei conflicts > 0
  | { op: 'purge_field'; tableId: TableId; fieldId: FieldId; nonEmptyRows: number; severity: 'destructive' }
  | { op: 'purge_table'; tableId: TableId; rows: number; severity: 'destructive' }
  | { op: 'rebuild_views'; severity: 'safe' };
```

### 3.4 Weitere Ports

```ts
export interface BlobPort {
  put(bytes: Uint8Array, mime: string): Promise<{ sha256: string; size: number }>; // idempotent
  get(sha256: string): Promise<Uint8Array | null>;
  has(sha256: string): Promise<boolean>;
  list(): AsyncIterable<{ sha256: string; size: number }>;
  delete(sha256: string): Promise<void>;   // nur durch Garbage Collection nach Referenzprüfung
}

export interface SyncPort {                // Implementierung ab 0.7
  status(): Promise<SyncStatus>;
  push(ops: JournalEntry[]): Promise<{ acceptedUpTo: string }>;
  pull(since: string): AsyncIterable<JournalEntry>;
}

export interface ClockPort { now(): Date; }           // testbar, HLC baut darauf auf
export interface RandomPort { bytes(n: number): Uint8Array; }

export interface AIPort {                  // ab 1.0, Anbieter austauschbar
  generateDefinition(req: { prompt: string; base?: AppDefinition; schema: object }): Promise<{ draft: unknown; notes: string }>;
}
```

### 3.5 Domain-Events

Events werden **nach dem Commit** veröffentlicht und tragen genug Information für Ansichten, Automationen und Sync. Sie sind die einzige Art, wie Module von Änderungen anderer Module erfahren.

```ts
interface EventMeta {
  eventVersion: 1;
  opId: string;        // Duplikaterkennung bei at-least-once-Zustellung
  cursor: string;      // Journal-Position, zum Fortsetzen externer Empfänger
  hlc: string;
  txId: string;
  actor: string;       // vom app-service aus der authentifizierten Verbindung gesetzt
  origin: 'ui' | 'import' | 'automation' | 'integration' | 'sync' | 'migration';
}

export type DomainEvent = EventMeta & (
  | { type: 'record.created' | 'record.updated' | 'record.deleted' | 'record.restored';
      appId: AppId; tableId: TableId; recordId: RecordId; changedFields?: FieldId[] }
  | { type: 'definition.published'; appId: AppId; revision: number }
  | { type: 'workspace.restored' }
);
```

`actor` und `origin` ermöglichen externen Empfängern wie Node-RED, ihre eigenen Änderungen zu erkennen und Schleifen zu vermeiden ([ADR-0020](../adr/0020-node-red-integration.md)).

### 3.6 Externe Integrations-API (ab 0.7)

Auf dem FORGE-Server wird das `rpc`-Protokoll zusätzlich als **öffentliche, versionierte HTTPS/WebSocket-API** angeboten: Commands, Queries, Ereignisstrom mit Cursor. Zugriff nur mit Tokens, die auf Apps/Tabellen und Lesen/Schreiben beschränkt sind. Erster vorgesehener Nutzer ist Node-RED über das Paket `node-red-contrib-forge` ([ADR-0020](../adr/0020-node-red-integration.md)). Es gibt keinen Zugriff auf SQL oder interne Tabellen.

## 4. Feldtyp-Registry

Jeder Feldtyp ist ein Modul mit derselben Struktur. Neue Typen werden durch Registrierung hinzugefügt, nicht durch Änderungen quer durch den Code.

```ts
export interface FieldTypeModule<TCanonical, TOptions> {
  type: FieldType;
  sqlColumn(options: TOptions): { sqlType: 'TEXT' | 'INTEGER' | 'REAL' | 'BLOB' | null; check?: string };
  validateOptions(options: unknown): ValidationIssue[];
  parse(input: unknown, options: TOptions): Result<TCanonical | null>;   // UI/Import → kanonisch
  toSql(value: TCanonical | null, options: TOptions): SqlValue;
  fromSql(value: SqlValue, options: TOptions): TCanonical | null;
  format(value: TCanonical | null, options: TOptions, locale: string): string;
  compare(a: TCanonical, b: TCanonical): number;
  convertTo(target: FieldType, value: TCanonical, options: TOptions): { ok: true; value: unknown } | { ok: false; reason: string };
  operators: FilterOperator[];            // welche Filter erlaubt sind
}
```

UI-Editoren für Feldtypen (`TextInput`, `CurrencyInput`, …) werden separat in `runtime-ui` registriert. So bleibt `field-types` UI-frei.
