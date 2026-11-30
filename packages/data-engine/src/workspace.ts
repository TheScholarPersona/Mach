/**
 * Workspace = eine SQLite-Datenbank mit allen Apps (ADR-0005). Öffnen führt Plattformmigrationen aus,
 * legt beim ersten Mal Workspace und lokales Gerät an und setzt die HLC hinter den letzten Journal-Eintrag.
 */
import {
  HybridLogicalClock,
  UuidV7Generator,
  cryptoRandom,
  newId,
  ok,
  parseHlc,
  systemClock,
  type Clock,
  type RandomSource,
  type Result,
} from '@forge/foundation';
import type { StoragePort } from '@forge/ports';
import { migratePlatform } from './platform/platform.ts';

export interface Workspace {
  readonly id: string;
  readonly name: string;
  readonly deviceId: string;
  readonly storage: StoragePort;
  readonly clock: Clock;
  readonly random: RandomSource;
  readonly hlc: HybridLogicalClock;
  readonly uuid: UuidV7Generator;
  nowIso(): string;
}

export interface OpenWorkspaceOptions {
  name?: string;
  deviceName?: string;
  clock?: Clock;
  random?: RandomSource;
  /**
   * Geräte-ID, die dieses Gerät behalten soll (nach dem Wiederherstellen eines Backups von einem anderen Gerät).
   * Verhindert, dass zwei Geräte dieselbe Identität tragen (wichtig für die spätere Synchronisation, ADR-0013).
   */
  keepDeviceId?: string;
  /** Ablage des Schnappschusses vor einem Plattform-Update (Schuld D11). */
  beforePlatformMigration?: (snapshot: Uint8Array, from: number, to: number) => Promise<void>;
}

export async function openWorkspace(storage: StoragePort, opts: OpenWorkspaceOptions = {}): Promise<Result<Workspace>> {
  const clock = opts.clock ?? systemClock;
  const random = opts.random ?? cryptoRandom;
  const migrated = await migratePlatform(storage, opts.beforePlatformMigration ? { beforeMigrate: opts.beforePlatformMigration } : {});
  if (!migrated.ok) return migrated;
  const nowIso = () => new Date(clock.nowMs()).toISOString();

  const { ws, device, lastHlc } = await storage.transaction(async (tx) => {
    let [ws] = await tx.all<{ id: string; name: string }>('SELECT id, name FROM _forge_workspace LIMIT 1');
    if (!ws) {
      ws = { id: newId('wsp', random), name: opts.name ?? 'Mein Workspace' };
      await tx.run('INSERT INTO _forge_workspace (id, name, created_at) VALUES (?, ?, ?)', [ws.id, ws.name, nowIso()]);
    }
    if (opts.keepDeviceId) {
      await tx.run('UPDATE _forge_device SET is_local = 0 WHERE id <> ?', [opts.keepDeviceId]);
      await tx.run('INSERT INTO _forge_device (id, name, created_at, is_local) VALUES (?, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET is_local = 1', [opts.keepDeviceId, opts.deviceName ?? 'Dieses Gerät', nowIso()]);
    }
    let [device] = await tx.all<{ id: string }>('SELECT id FROM _forge_device WHERE is_local = 1 LIMIT 1');
    if (!device) {
      device = { id: newId('dev', random) };
      await tx.run('INSERT INTO _forge_device (id, name, created_at, is_local) VALUES (?, ?, ?, 1)', [device.id, opts.deviceName ?? 'Dieses Gerät', nowIso()]);
    }
    const [last] = await tx.all<{ hlc: string | null }>('SELECT max(hlc) AS hlc FROM _forge_journal');
    return { ws, device, lastHlc: last?.hlc ?? null };
  });

  const hlc = new HybridLogicalClock(device.id, clock, undefined, lastHlc && parseHlc(lastHlc).ok ? lastHlc : undefined);
  return ok({ id: ws.id, name: ws.name, deviceId: device.id, storage, clock, random, hlc, uuid: new UuidV7Generator(clock, random), nowIso });
}
