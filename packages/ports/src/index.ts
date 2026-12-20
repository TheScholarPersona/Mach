/**
 * Ports (docs/architecture/05-module-und-schnittstellen.md §3). Vorläufige Verträge [EMPFEHLUNG].
 * Adapter implementieren diese Schnittstellen; der Kern kennt nur sie.
 */
import type { Clock, RandomSource } from '@forge/foundation';

export type ClockPort = Clock;
export type RandomPort = RandomSource;

// ---------- Speicher ----------
export type SqlValue = string | number | bigint | Uint8Array | null;

export interface SqlTx {
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  all<R = Record<string, SqlValue>>(sql: string, params?: readonly SqlValue[]): Promise<R[]>;
}

export interface StorageInfo {
  engine: string;
  version: string;
  vfs?: string;
  persistent: boolean;
  sizeBytes: number;
}

export interface StoragePort {
  open(opts: { workspaceId: string; create?: boolean }): Promise<void>;
  close(): Promise<void>;
  /** Führt fn in genau einer Transaktion aus. Wirft fn, wird zurückgerollt. */
  transaction<T>(fn: (tx: SqlTx) => Promise<T>, mode?: 'read' | 'write'): Promise<T>;
  /** Konsistenter Schnappschuss der gesamten Datenbank. */
  snapshot(): Promise<Uint8Array>;
  /** Ersetzt die Datenbank. Nur über den Restore-Ablauf aufrufen. */
  restore(bytes: Uint8Array): Promise<void>;
  info(): Promise<StorageInfo>;
}

// ---------- Binärdateien (ab 0.2) ----------
export interface BlobPort {
  put(bytes: Uint8Array): Promise<{ sha256: string; size: number }>;
  get(sha256: string): Promise<Uint8Array | null>;
  has(sha256: string): Promise<boolean>;
  list(): AsyncIterable<{ sha256: string; size: number }>;
  delete(sha256: string): Promise<void>;
}

// ---------- Synchronisation (ADR-0082) ----------
export interface JournalEntry {
  seq: number;
  opId: string;
  hlc: string;
  deviceId: string;
  actor: string;
  txId: string;
  kind: string;
  appId: string | null;
  tableId: string | null;
  recordId: string | null;
  payload: unknown;
}

export interface SyncStatus {
  state: 'disabled' | 'idle' | 'syncing' | 'offline' | 'error';
  lastSyncedHlc: string | null;
  pending: number;
  message?: string;
}

export interface SyncPort {
  status(): Promise<SyncStatus>;
  push(ops: readonly JournalEntry[]): Promise<{ acceptedUpTo: string }>;
  pull(since: string): AsyncIterable<JournalEntry>;
}

// ---------- KI (ab 1.0, ADR-0018) ----------
export interface AIPort {
  generateDefinition(req: { prompt: string; base?: unknown; schema: object }): Promise<{ draft: unknown; notes: string }>;
}

// ---------- Schnappschüsse vor Migrationen (docs/architecture/08, Schuld D11) ----------
export interface SnapshotInfo {
  ref: string;
  createdAt: string;
  reason: string;
  sizeBytes: number;
}

export interface SnapshotPort {
  /** Legt einen Schnappschuss ab; ältere über die Aufbewahrungsgrenze hinaus werden entfernt. */
  put(bytes: Uint8Array, meta: { reason: string; createdAt: string }): Promise<SnapshotInfo>;
  /** Neueste zuerst. */
  list(): Promise<SnapshotInfo[]>;
  get(ref: string): Promise<Uint8Array | null>;
  delete(ref: string): Promise<void>;
}

/**
 * HTTP-Zugang für Verbindungen zu fremden REST-Diensten (Stufe R1, ADR-0046). Der Kern ruft das Netz nie selbst auf;
 * die Laufzeit (Worker) setzt diesen Port mit fetch um. Die Netzwerkregel (CSP) begrenzt ihn zusätzlich auf freigegebene Adressen.
 */
export interface HttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
  /** Höchstdauer in Millisekunden; ohne Angabe gilt die Vorgabe der Laufzeit (15 s). */
  timeoutMs?: number;
}
export interface HttpResponse {
  status: number;
  contentType: string;
  text: string;
}
export interface HttpPort {
  request(req: HttpRequest): Promise<HttpResponse>;
}
