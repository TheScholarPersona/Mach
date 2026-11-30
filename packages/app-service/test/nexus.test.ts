import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { newAppDefinition } from '@forge/studio-core';
import { ForgeService, type SessionService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', name: 'fld_7c9v1b3n5m' };

async function setup() {
  let now = Date.parse('2026-11-30T10:00:00.000Z');
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => (now += 1000) } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')) as AppDefinition));
  return { designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}
const create = async (u: SessionService, appId: string, tableId: string, values: Record<string, unknown>) => {
  const r = await u.execute({ type: 'record.create', appId, tableId, values: values as never });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.record!;
};

describe('Nexus-Startseite (Stufe E2)', () => {
  it('Kennzahlen je App und Tabelle; zuletzt bearbeitet in Reihenfolge, ohne Papierkorb', async () => {
    const { user } = await setup();
    const a = await create(user, APP, FZ, { [F.kz]: 'M-A 1', [F.hersteller]: 'VW' });
    const b = await create(user, APP, FZ, { [F.kz]: 'M-B 2', [F.hersteller]: 'BMW' });
    await create(user, APP, HA, { [F.name]: 'Erika' });
    unwrap(await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: a.id, patch: { [F.hersteller]: 'Audi' } as never, expectedVersion: a.version }).then((x) => (x.ok ? { ok: true as const, value: x } : x)));
    await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: b.id });

    const n = await user.nexus(10);
    expect(n.apps).toHaveLength(1);
    expect(n.apps[0]!.tables.map((t) => `${t.name}=${t.count}`)).toEqual(['Fahrzeuge=1', 'Halter=1']);
    expect(n.apps[0]!.lastChangeAt).toMatch(/^2026-11-30T10:00:\d\d\.000Z$/);
    expect(n.recent.map((r) => `${r.title}:${r.lastKind}`)).toEqual(['M-A 1:record.update', 'Erika:record.insert']);
    expect(n.recent[0]).toMatchObject({ appId: APP, tableId: FZ, recordId: a.id });
  });

  it('Suche über alle Apps', async () => {
    const { designer, user } = await setup();
    const def = newAppDefinition('Haushalt', new Set(['fahrzeugverwaltung']));
    const appId = unwrap(await designer.installApp(def, 'studio'));
    const t = def.tables[0]!;
    await create(user, appId, t.id, { [t.primaryFieldId]: 'Erika Geburtstag' });
    await create(user, APP, HA, { [F.name]: 'Erika Muster' });
    const hits = await user.searchAll('erika');
    expect(hits.map((h) => `${h.appId === APP ? 'Fahrzeuge' : 'Haushalt'}:${h.title}`).sort()).toEqual(['Fahrzeuge:Erika Muster', 'Haushalt:Erika Geburtstag']);
    expect((await user.nexus()).apps.map((x) => x.name).sort()).toEqual(['Fahrzeugverwaltung', 'Haushalt']);
  });
});
