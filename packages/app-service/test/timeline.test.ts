import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m' };

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')) as AppDefinition));
  return { user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}

describe('Zeitstrahl und Verlauf (Stufe G2)', () => {
  it('Zeitstrahl: alle Arten neueste zuerst, mit Titel, Zustand, Feldnamen; Filter und Weiterblättern', async () => {
    const { user } = await setup();
    const h = await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika' } });
    const a = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-A 1', [F.hersteller]: 'VW', [F.halter]: h.ok ? h.record!.id : null } as never });
    if (!a.ok) throw new Error('anlegen');
    const u = await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: a.record!.id, patch: { [F.hersteller]: 'Audi' }, expectedVersion: a.record!.version });
    await user.execute({ type: 'record.delete', appId: APP, tableId: HA, recordId: h.ok ? h.record!.id : '' }).catch(() => null);
    const t = await user.timeline();
    const recs = t.items.filter((i) => i.recordId);
    // Löschen des Halters ist durch die Verknüpfung blockiert und erscheint daher nicht
    expect(recs.map((r) => [r.kind, r.title])).toEqual([['record.update', 'M-A 1'], ['record.insert', 'M-A 1'], ['record.insert', 'Erika']]);
    const upd = t.items.find((i) => i.kind === 'record.update' && i.recordId === a.record!.id)!;
    expect([upd.title, upd.state, upd.appName, upd.tableName, upd.fields.map((f) => f.label)]).toEqual(['M-A 1', 'alive', 'Fahrzeugverwaltung', 'Fahrzeuge', ['Hersteller']]);
    expect(t.items.some((i) => i.kind === 'definition.publish' && typeof i.revision === 'number' && i.title === null)).toBe(true);
    // nur Anlegen
    const ins = await user.timeline({ kinds: ['record.insert'] });
    expect(ins.items.every((i) => i.kind === 'record.insert')).toBe(true);
    // Weiterblättern ohne Lücken und Doppelte
    const p1 = await user.timeline({ limit: 2 });
    const p2 = await user.timeline({ limit: 2, before: p1.next! });
    expect(p1.items.length).toBe(2);
    expect([...p1.items, ...p2.items].map((i) => i.seq)).toEqual(t.items.slice(0, p1.items.length + p2.items.length).map((i) => i.seq));
    expect(u.ok).toBe(true);
  });

  it('Verlauf: Werte vorher/nachher lesbar formatiert, Verknüpfung mit Namen, auch nach Löschen', async () => {
    const { user } = await setup();
    const hr = await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika' } });
    if (!hr.ok) throw new Error('anlegen');
    const h = hr.record!;
    const a = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-A 1', [F.hersteller]: 'VW', [F.preis]: 2_499_990n } as never });
    if (!a.ok) throw new Error('anlegen');
    const u = await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: a.record!.id, patch: { [F.preis]: 2_000_000n, [F.halter]: h.id } as never, expectedVersion: a.record!.version });
    expect(u.ok).toBe(true);
    await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: a.record!.id });
    const hist = await user.recordHistory(APP, FZ, a.record!.id);
    expect([hist.title, hist.state]).toEqual(['M-A 1', 'trash']);
    expect(hist.entries.map((e) => e.kind)).toEqual(['record.delete', 'record.update', 'record.insert']);
    const change = hist.entries[1]!.changes;
    expect(change.find((c) => c.label === 'Kaufpreis')).toMatchObject({ before: expect.stringMatching(/^24\.999,90\s€$/), after: expect.stringMatching(/^20\.000,00\s€$/) });
    expect(change.find((c) => c.label === 'Halter')).toMatchObject({ before: '', after: 'Erika' });
    expect(hist.entries[2]!.changes.map((c) => c.label)).toEqual(expect.arrayContaining(['Kennzeichen', 'Hersteller', 'Kaufpreis']));
  });
});
