/**
 * Öffentliche Verträge der Anwendungsschicht (docs/architecture/05 §3.2, §3.5).
 * Alle Typen sind per structured clone übertragbar (RPC zum Worker, später HTTP/WebSocket, ADR-0020).
 */
import type { ForgeError } from '@forge/foundation';
import type { CanonicalValue } from '@forge/field-types';
import type { RecordData } from '@forge/data-engine';

/** Rolle der Verbindung (docs/architecture/01 §5.3). `user` = Runtime: Daten ja, Struktur nein. */
export type Role = 'designer' | 'user';
export type Origin = 'ui' | 'import' | 'automation' | 'integration' | 'sync' | 'migration';

export interface Session {
  /** Wer handelt, z. B. `user:local`, `integration:node-red`. Wird vom Dienst gesetzt, nie vom Aufrufer eines Commands. */
  actor: string;
  role: Role;
  origin: Origin;
}

export type FieldValues = Readonly<Record<string, CanonicalValue | null>>;

interface CommandBase {
  appId: string;
  tableId: string;
  /** Idempotenzschlüssel: gleicher Schlüssel → Command wird höchstens einmal ausgeführt. */
  clientOpId?: string;
}

export type Command =
  | (CommandBase & { type: 'record.create'; values: FieldValues })
  | (CommandBase & { type: 'record.update'; recordId: string; patch: FieldValues; expectedVersion: number })
  | (CommandBase & { type: 'record.delete'; recordId: string })
  | (CommandBase & { type: 'record.restore'; recordId: string })
  /** Endgültiges Löschen verlangt die ausdrückliche Bestätigung `confirm: 'purge'`. */
  | (CommandBase & { type: 'record.purge'; recordId: string; confirm: 'purge' });

export interface FieldIssue {
  fieldId: string;
  code: string;
  message: string;
}

export type CommandResult =
  | { ok: true; txId: string; record: RecordData | null; duplicate: boolean }
  | { ok: false; error: ForgeError; fieldIssues?: FieldIssue[] };

export interface EventMeta {
  eventVersion: 1;
  opId: string;
  /** Journal-Position zum Fortsetzen externer Empfänger. */
  cursor: string;
  hlc: string;
  txId: string;
  actor: string;
  origin: Origin;
}

export type DomainEvent = EventMeta &
  (
    | { type: 'record.created' | 'record.updated' | 'record.deleted' | 'record.restored' | 'record.purged'; appId: string; tableId: string; recordId: string; changedFields?: string[] }
    | { type: 'definition.published'; appId: string; revision: number }
    | { type: 'workspace.restored' }
  );

export interface EventFilter {
  appId?: string;
  tableId?: string;
  types?: DomainEvent['type'][];
}
