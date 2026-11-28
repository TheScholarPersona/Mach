/**
 * RPC-Vertrag zwischen Oberfläche (Haupt-Thread) und Worker. Werte werden per structured clone übertragen
 * (BigInt eingeschlossen). VORLÄUFIG: wird in Schritt 2.6 durch @forge/app-service ersetzt (Technische Schuld D9).
 */
import type { Result } from '@forge/foundation';
import type { AppDefinition } from '@forge/definition';
import type { FieldValues, QueryResult, QuerySpec, RecordData } from '@forge/data-engine';
import type { BackupVerification } from '@forge/vault';

export interface InitInfo {
  sqliteVersion: string;
  persistent: boolean;
  fallbackReason?: string;
  workspaceId: string;
  deviceId: string;
}

export interface FieldIssue {
  fieldId: string;
  message: string;
}

export type WriteResult = Result<RecordData> & { fieldIssues?: FieldIssue[] };

export interface ForgeApi {
  init(wasmGz: Uint8Array): Promise<InitInfo>;
  listApps(): Promise<{ id: string; key: string; name: string }[]>;
  installApp(definition: unknown): Promise<Result<string>>;
  getDefinition(appId: string): Promise<AppDefinition>;
  query(appId: string, spec: QuerySpec): Promise<QueryResult>;
  create(appId: string, tableId: string, values: FieldValues): Promise<WriteResult>;
  update(appId: string, tableId: string, id: string, patch: FieldValues, expectedVersion: number): Promise<WriteResult>;
  remove(appId: string, tableId: string, id: string): Promise<WriteResult>;
  restore(appId: string, tableId: string, id: string): Promise<WriteResult>;
  storageInfo(): Promise<{ sizeBytes: number; persistent: boolean; vfs?: string; journalEntries: number }>;
  settings(): Promise<{ lastBackupAt: string | null }>;
  createBackup(): Promise<FileOut>;
  /** Prüft ein Backup; bei Erfolg wird es im Worker vorgehalten und über `token` wiederhergestellt. */
  verifyBackup(bytes: Uint8Array): Promise<{ token: string | null; report: Omit<BackupVerification, 'sqlite'> }>;
  /** Sichert zuerst den aktuellen Stand (Rückgabe) und ersetzt dann den Workspace. */
  restoreBackup(token: string): Promise<{ preRestore: FileOut; info: InitInfo }>;
  exportCsv(appId: string, tableId: string): Promise<FileOut>;
}

export interface FileOut {
  bytes: Uint8Array;
  fileName: string;
  mime: string;
}

export type RpcRequest = { id: number; method: keyof ForgeApi; args: unknown[] };
export type RpcResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };
