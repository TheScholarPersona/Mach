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
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m' };

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')) as AppDefinition));
  const wiki = unwrap(await designer.installTemplate(JSON.parse(readFileSync(new URL('../../../schema/templates/wiki.forgetemplate.json', import.meta.url), 'utf8')), { withData: true }));
  const create = async (tableId: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: APP, tableId, values: values as never });
    if (!r.ok) throw new Error(r.error.message);
    return r.record!;
  };
  const erika = await create(HA, { [F.name]: 'Erika' });
  await create(HA, { [F.name]: 'Max' }); // ohne Verbindung
  const a = await create(FZ, { [F.kz]: 'M-A 1', [F.hersteller]: 'VW', [F.halter]: erika.id });
  await create(FZ, { [F.kz]: 'M-B 2', [F.hersteller]: 'VW', [F.halter]: erika.id });
  return { user, wikiApp: wiki.appId, erika, a };
}

describe('Wissensgraph (Stufe G3)', () => {
  it('Überblick: Verknüpfungen und Wiki-Verweise als Kanten, unverbundene Einträge weggelassen, Layout im Bereich', async () => {
    const { user } = await setup();
    const g = await user.mindGraph();
    const labels = g.nodes.map((n) => n.label);
    expect(labels).toEqual(expect.arrayContaining(['Erika', 'M-A 1', 'M-B 2', 'Startseite', 'Projekt Gartenhaus', 'Rezepte', 'Einkaufsliste Baumarkt']));
    expect(labels).not.toContain('Max');
    const erika = g.nodes.findIndex((n) => n.label === 'Erika');
    expect(g.nodes[erika]!.degree).toBe(2);
    expect(g.edges.filter((e) => e.kind === 'ref').every((e) => e.label === 'Halter')).toBe(true);
    // Gegenseitige Verweise (Gartenhaus ↔ Einkaufsliste, Gartenhaus ↔ Startseite) ergeben je eine Kante
    const wiki = g.edges.filter((e) => e.kind === 'wiki').map((e) => [g.nodes[e.from]!.label, g.nodes[e.to]!.label].sort().join(' – ')).sort();
    expect(wiki).toEqual(['Einkaufsliste Baumarkt – Projekt Gartenhaus', 'Projekt Gartenhaus – Startseite', 'Rezepte – Startseite']);
    expect(g.tables.map((t) => t.name).sort()).toEqual(['Fahrzeuge', 'Halter', 'Seiten']);
    for (const n of g.nodes) expect(n.x >= 0 && n.x <= 1000 && n.y >= 0 && n.y <= 1000).toBe(true);
    expect((await user.mindGraph({ includeIsolated: true })).nodes.some((n) => n.label === 'Max')).toBe(true);
  });

  it('Umgebung eines Eintrags mit Tiefe; App-Filter', async () => {
    const { user, erika, a, wikiApp } = await setup();
    const d1 = await user.mindGraph({ focus: { appId: APP, tableId: FZ, recordId: a.id }, depth: 1 });
    expect(d1.nodes.map((n) => n.label).sort()).toEqual(['Erika', 'M-A 1']);
    const d2 = await user.mindGraph({ focus: { appId: APP, tableId: FZ, recordId: a.id }, depth: 2 });
    expect(d2.nodes.map((n) => n.label).sort()).toEqual(['Erika', 'M-A 1', 'M-B 2']);
    expect(d2.nodes.find((n) => n.recordId === erika.id)!.degree).toBe(2);
    const w = await user.mindGraph({ appId: wikiApp });
    expect(w.nodes.every((n) => n.appId === wikiApp)).toBe(true);
    expect(w.tables).toHaveLength(1);
  });
});
