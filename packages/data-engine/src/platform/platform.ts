import type { SqlTx, StoragePort } from '@forge/ports';
import { err, forgeError, ok, type Result } from '@forge/foundation';
import { PLATFORM_MIGRATIONS, PLATFORM_SCHEMA_VERSION } from './migrations.ts';

export async function platformVersion(tx: SqlTx): Promise<number> {
  const [row] = await tx.all<{ user_version: number }>('PRAGMA user_version');
  return Number(row?.user_version ?? 0);
}

/** Splittet ein Migrationsskript an Anweisungsgrenzen (Migrationen enthalten keine Trigger/Strings mit „;“). */
const statements = (sql: string) =>
  sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);

export interface PlatformMigrationResult {
  from: number;
  to: number;
  /** Schnappschuss vor der Migration (nur wenn migriert wurde und `snapshot` gewünscht). */
  snapshot?: Uint8Array;
}

/**
 * Bringt das Plattformschema auf den Stand des Codes – alles in EINER Transaktion.
 * Ist die Datenbank neuer als der Code, wird abgebrochen (nur lesend öffnen).
 */
export async function migratePlatform(
  storage: StoragePort,
  opts: { snapshot?: boolean; beforeMigrate?: (snapshot: Uint8Array, from: number, to: number) => Promise<void> } = {},
): Promise<Result<PlatformMigrationResult>> {
  const current = await storage.transaction(platformVersion, 'read');
  if (current > PLATFORM_SCHEMA_VERSION) {
    return err(forgeError('platform.too_new', `Workspace stammt von einer neueren CUONG-OS-Version (Schema ${current} > ${PLATFORM_SCHEMA_VERSION}). Nur lesend öffnen.`));
  }
  if (current === PLATFORM_SCHEMA_VERSION) return ok({ from: current, to: current });
  const snapshot = (opts.snapshot || opts.beforeMigrate) && current > 0 ? await storage.snapshot() : undefined;
  // Schnappschuss wird VOR der Migration abgelegt – scheitert die Ablage, wird nicht migriert.
  if (snapshot && opts.beforeMigrate) await opts.beforeMigrate(snapshot, current, PLATFORM_SCHEMA_VERSION);
  await storage.transaction(async (tx) => {
    for (const m of PLATFORM_MIGRATIONS) {
      if (m.version <= current) continue;
      for (const s of statements(m.sql)) await tx.run(s);
      await tx.run(`PRAGMA user_version = ${m.version}`);
    }
  });
  return ok({ from: current, to: PLATFORM_SCHEMA_VERSION, ...(snapshot ? { snapshot } : {}) });
}

export interface ForgeDatabaseInfo {
  workspaceName: string;
  createdAt: string;
  schemaVersion: number;
}

/**
 * Erkennt eine CUONG-OS-Datenbank (ADR-0064): Plattformschema > 0 und genau ein Arbeitsbereich in `_forge_workspace`.
 * Eine fremde SQLite-Datei liefert `null` – sie darf NICHT migriert werden, sonst entstünden Plattformtabellen darin.
 */
export async function forgeDatabaseInfo(tx: SqlTx): Promise<ForgeDatabaseInfo | null> {
  const schemaVersion = await platformVersion(tx);
  if (schemaVersion <= 0) return null;
  const has = await tx.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_forge_workspace'");
  if (!has.length) return null;
  const rows = await tx.all<{ name: string; created_at: string }>('SELECT name, created_at FROM _forge_workspace LIMIT 2');
  if (rows.length !== 1) return null;
  return { workspaceName: rows[0]!.name, createdAt: rows[0]!.created_at, schemaVersion };
}
