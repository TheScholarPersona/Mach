import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { decodeFileRef } from '@forge/field-types';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', docs: 'fld_dokumente01' };
const DAY = 86_400_000;

async function setup() {
  const now = { t: Date.parse('2026-11-30T12:00:00.000Z') };
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  def.tables[0]!.fields.push({ id: F.docs, key: 'dokumente', label: 'Dokumente', type: 'file', options: { maxFiles: 1 } });
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => (now.t += 1000) } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs: new MemoryBlobStore(), openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(def));
  return { designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }), now };
}
const txt = (s: string) => new TextEncoder().encode(s);

describe('Dokumententresor (Stufe F2)', () => {
  it('Versionen aus dem Journal, alte Version wiederherstellen – Datei überlebt das Aufräumen', async () => {
    const { user, designer, now } = await setup();
    const v1 = unwrap(await user.putFile(txt('Fassung 1'), 'text/plain', 'Vertrag v1.txt'));
    const v2 = unwrap(await user.putFile(txt('Fassung 2'), 'text/plain', 'Vertrag v2.txt'));
    const c = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-D 1', [F.hersteller]: 'VW', [F.docs]: [v1] } as never });
    const rec = c.ok ? c.record! : null;
    const u = await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: rec!.id, patch: { [F.docs]: [v2] } as never, expectedVersion: rec!.version });
    // anderes Feld ändern: erscheint NICHT in der Dateihistorie
    await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: rec!.id, patch: { [F.hersteller]: 'Audi' } as never, expectedVersion: u.ok ? u.record!.version : 0 });
    const h = await user.fileHistory(APP, FZ, rec!.id, F.docs);
    expect(h.map((x) => `${x.kind}:${x.refs.map((r) => decodeFileRef(r)!.name).join()}`)).toEqual(['record.update:Vertrag v2.txt', 'record.insert:Vertrag v1.txt']);
    expect(h[0]!.at > h[1]!.at).toBe(true);

    // Aufräumen nach Karenzzeit: v1 bleibt (im Journal erwähnt)
    now.t += 10 * DAY;
    expect(unwrap(await designer.collectGarbage()).files).toBe(0);
    expect(new TextDecoder().decode((await user.getFile(decodeFileRef(v1)!.sha256))!)).toBe('Fassung 1');

    // Wiederherstellen = normale, rückgängig machbare Änderung
    const cur = (await user.getRecord(APP, FZ, rec!.id))!;
    const back = await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: rec!.id, patch: { [F.docs]: h[1]!.refs } as never, expectedVersion: cur.version });
    expect(back.ok && back.record!.values[F.docs]).toEqual([v1]);
    expect((await user.fileHistory(APP, FZ, rec!.id, F.docs)).length).toBe(3);
    expect(await user.fileHistory(APP, FZ, rec!.id, F.hersteller)).toEqual([]); // kein Dateifeld
  });

  it('Suche findet Einträge über Dateinamen (auch mit Doppelpunkt und Umlaut im Namen)', async () => {
    const { user } = await setup();
    const a = unwrap(await user.putFile(txt('x'), 'application/pdf', 'Kfz-Brief: Zulassungsbescheinigung Teil II.pdf'));
    const b = unwrap(await user.putFile(txt('y'), 'application/pdf', 'Versicherungspolice Übersicht.pdf'));
    await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-S 1', [F.hersteller]: 'VW', [F.docs]: [a] } as never });
    await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-S 2', [F.hersteller]: 'BMW', [F.docs]: [b] } as never });
    const find = async (q: string) => (await user.query(APP, { tableId: FZ, search: q })).records.map((r) => r.values[F.kz]);
    expect(await find('zulassungsbesch')).toEqual(['M-S 1']);
    expect(await find('ubersicht')).toEqual(['M-S 2']);
    expect(await find('pdf')).toHaveLength(2);
    expect(await find('application')).toEqual([]); // MIME-Typ und Hash sind nicht durchsuchbar
    const hits = await user.search(APP, 'zulassung');
    expect(hits[0]?.title).toBe('M-S 1');
  });
});
