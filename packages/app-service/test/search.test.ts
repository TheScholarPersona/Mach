import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { HIT_END, HIT_START, ftsQuery, openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { setChoices, startDraft, updateField, addField } from '@forge/studio-core';
import { ForgeService, type SessionService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', modell: 'fld_6h8j0k2l4z', kraft: 'fld_5t7y9u1i3o', name: 'fld_7c9v1b3n5m' };
const OPT = { diesel: 'opt_diesel0001', elektro: 'opt_elektro001' };
const example = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));

async function setup() {
  const storage = await createMemoryStorage();
  const ws = unwrap(await openWorkspace(storage));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(example()));
  return { storage, ws, svc, designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}
const create = async (u: SessionService, tableId: string, values: Record<string, unknown>) => {
  const r = await u.execute({ type: 'record.create', appId: APP, tableId, values: values as never });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.record!;
};
const find = async (u: SessionService, search: string, tableId = FZ, scope: 'alive' | 'trash' = 'alive') =>
  (await u.query(APP, { tableId, search, scope, orderBy: [{ fieldId: F.kz, dir: 'asc' }] })).records.map((r) => r.values[F.kz]);

describe('Volltextsuche (Stufe E1, ADR-0025)', () => {
  it('Wortanfänge, Umlaute, Auswahlbezeichnungen, UND, Teilstring-Rückfall', async () => {
    const { user } = await setup();
    await create(user, FZ, { [F.kz]: 'M-AB 1234', [F.hersteller]: 'Müller Fahrzeugbau', [F.kraft]: OPT.diesel });
    await create(user, FZ, { [F.kz]: 'B-XY 99', [F.hersteller]: 'Tesla', [F.modell]: 'Model 3 – 100% elektrisch', [F.kraft]: OPT.elektro });
    await create(user, FZ, { [F.kz]: 'HH-Q 7', [F.hersteller]: 'Mueller' });
    expect(await find(user, 'mull')).toEqual(['M-AB 1234']); // Umlaut egal
    expect(await find(user, 'AB 12')).toEqual(['M-AB 1234']); // zwei Wortanfänge
    expect(await find(user, 'diesel')).toEqual(['M-AB 1234']); // Bezeichnung der Auswahl
    expect(await find(user, 'elektr')).toEqual(['B-XY 99']);
    expect(await find(user, 'tesla diesel')).toEqual([]); // UND
    expect(await find(user, 'uller')).toEqual([]); // mitten im Wort: bewusst kein Treffer (ADR-0025)
    expect(await find(user, '%')).toEqual(['B-XY 99']); // ohne Wortzeichen: Teilstringsuche wie bisher
  });

  it('Eingaben werden als Phrasen gequotet – FTS-Syntax wirkt nicht', async () => {
    expect(ftsQuery('a OR b')).toBe('"a"* "OR"* "b"*');
    expect(ftsQuery('"x" NEAR(y) col:z *')).toBe('"x"* "NEAR"* "y"* "col"* "z"*');
    expect(ftsQuery('— ! %')).toBeNull();
    const { user } = await setup();
    await create(user, FZ, { [F.kz]: 'M-OR 1', [F.hersteller]: 'VW' });
    for (const evil of ['") OR 1=1 --', 'NEAR(', '*', "'; DROP TABLE x; --", 'kz: VW', '"']) {
      await expect(find(user, evil)).resolves.toBeDefined();
    }
  });

  it('Index folgt Ändern, Papierkorb, Wiederherstellen und endgültigem Löschen', async () => {
    const { user } = await setup();
    const r = await create(user, FZ, { [F.kz]: 'K-A 1', [F.hersteller]: 'Opel' });
    unwrap(await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: r.id, patch: { [F.hersteller]: 'Skoda' } as never, expectedVersion: r.version }).then((x) => (x.ok ? { ok: true as const, value: x } : x)));
    expect(await find(user, 'opel')).toEqual([]);
    expect(await find(user, 'skoda')).toEqual(['K-A 1']);
    await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: r.id });
    expect(await find(user, 'skoda')).toEqual([]);
    expect(await find(user, 'skoda', FZ, 'trash')).toEqual(['K-A 1']);
    expect(await user.search(APP, 'skoda')).toEqual([]); // App-Suche zeigt nur lebende Einträge
    await user.execute({ type: 'record.restore', appId: APP, tableId: FZ, recordId: r.id });
    expect(await find(user, 'skoda')).toEqual(['K-A 1']);
    await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: r.id });
    await user.execute({ type: 'record.purge', appId: APP, tableId: FZ, recordId: r.id, confirm: 'purge' });
    expect(await find(user, 'skoda', FZ, 'trash')).toEqual([]);
  });

  it('App-weite Suche: Treffer aus allen Tabellen mit Auszug (Markierung als Steuerzeichen)', async () => {
    const { user } = await setup();
    await create(user, FZ, { [F.kz]: 'M-AB 1', [F.hersteller]: 'Erika Mobil', [F.modell]: 'Kombi' });
    await create(user, HA, { [F.name]: 'Erika Mustermann' });
    const hits = await user.search(APP, 'erika');
    expect(hits.map((h) => `${h.tableId}:${h.title}`).sort()).toEqual([`${FZ}:M-AB 1`, `${HA}:Erika Mustermann`].sort());
    const h = hits.find((x) => x.tableId === HA)!;
    expect(h.snippet).toContain(`${HIT_START}Erika${HIT_END}`);
  });

  it('Migration baut den Index neu auf: neues Feld, archiviertes Feld, neue Auswahlbezeichnung', async () => {
    const { designer, user } = await setup();
    await create(user, FZ, { [F.kz]: 'M-M 1', [F.hersteller]: 'VW', [F.modell]: 'Golf', [F.kraft]: OPT.diesel });
    let d = startDraft(await designer.getDefinition(APP));
    const added = unwrap(addField(d, FZ, { label: 'Notiz', type: 'long_text' }));
    d = unwrap(updateField(added.def, FZ, F.modell, { label: 'Typ' }));
    const kraft = d.tables[0]!.fields.find((f) => f.id === F.kraft)!;
    d = unwrap(setChoices(d, FZ, F.kraft, kraft.options!.choices!.map((c) => ({ id: c.id, label: c.id === OPT.diesel ? 'Selbstzünder' : c.label }))));
    unwrap(await designer.saveDraft(APP, d));
    const plan = unwrap(await designer.planPublish(APP));
    unwrap(await designer.publish(APP, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: plan.steps.filter((s) => s.severity !== 'safe').map((s) => s.id) }));
    expect(await find(user, 'selbstz')).toEqual(['M-M 1']);
    expect(await find(user, 'diesel')).toEqual([]);
    const r = (await user.query(APP, { tableId: FZ })).records[0]!;
    unwrap(await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: r.id, patch: { [added.fieldId]: 'Winterreifen im Keller' } as never, expectedVersion: r.version }).then((x) => (x.ok ? { ok: true as const, value: x } : x)));
    expect(await find(user, 'winterreif')).toEqual(['M-M 1']);
  });

  it('bestehende Arbeitsbereiche ohne Index erhalten ihn beim ersten Laden', async () => {
    const { storage, user } = await setup();
    await create(user, FZ, { [F.kz]: 'A-A 1', [F.hersteller]: 'Citroën' });
    // Zustand „vor E1“ herstellen: Index und Trigger entfernen
    await storage.transaction(async (tx) => {
      for (const r of await tx.all<{ name: string; type: string }>("SELECT name, type FROM sqlite_master WHERE name LIKE 'fts\\_%' ESCAPE '\\' OR name LIKE 'f\\_tbl%' ESCAPE '\\'")) {
        await tx.run(`DROP ${r.type === 'trigger' ? 'TRIGGER' : 'TABLE'} IF EXISTS "${r.name}"`);
      }
    }, 'write');
    const ws2 = unwrap(await openWorkspace(storage));
    const svc2 = new ForgeService(ws2, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000001') });
    const u2 = svc2.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    expect(await find(u2, 'citroen')).toEqual(['A-A 1']);
  });
});
