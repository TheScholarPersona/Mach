import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService, linkCandidates, type LinkTable } from '../src/index.ts';

const tpl = (name: string) => JSON.parse(readFileSync(new URL(`../../../schema/templates/${name}.forgetemplate.json`, import.meta.url), 'utf8'));

/** Wiki (mit Beispieldaten) und CRM als zwei Apps; ein Kontakt „Anna Müller“, eine Seite „Treffen“ mit Verweis über Apps. */
async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const wiki = unwrap(await designer.installTemplate(tpl('wiki'), { withData: true })).appId;
  const crm = unwrap(await designer.installTemplate(tpl('crm'), { name: 'CRM' })).appId;
  const wdef = (await designer.getDefinition(wiki))!;
  const seiten = wdef.tables[0]!;
  const inhalt = seiten.fields.find((f) => f.type === 'long_text')!.id;
  const kontakte = (await designer.getDefinition(crm))!.tables.find((t) => t.name === 'Kontakte')!;
  const create = async (appId: string, tableId: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId, tableId, values: values as never });
    if (!r.ok) throw new Error(r.error.message);
    return r.record!;
  };
  const anna = await create(crm, kontakte.id, { [kontakte.primaryFieldId]: 'Anna Müller' });
  const treffen = await create(wiki, seiten.id, { [seiten.primaryFieldId]: 'Treffen', [inhalt]: 'Mit [[CRM/Kontakte/Anna Müller|Anna]] und [[CRM/Kontakte/Bernd]] gesprochen.' });
  return { designer, user, wiki, crm, seiten, inhalt, kontakte, anna, treffen, create };
}

describe('Verweise im Markdown über Tabellen und Apps (ADR-0094)', () => {
  it('Kandidaten: Präfix nur, wenn es eine Tabelle bzw. App und Tabelle benennt; sonst ganzer Text als Titel derselben Tabelle', () => {
    const tables: LinkTable[] = [
      { appId: 'a1', appName: 'Wiki', tableId: 't1', tableName: 'Seiten' },
      { appId: 'a1', appName: 'Wiki', tableId: 't2', tableName: 'Projekte' },
      { appId: 'a2', appName: 'CRM', tableId: 't3', tableName: 'Kontakte' },
    ];
    const from = { appId: 'a1', tableId: 't1' };
    expect(linkCandidates('projekte/Gartenhaus', from, tables)).toEqual([{ appId: 'a1', tableId: 't2', title: 'Gartenhaus' }, { appId: 'a1', tableId: 't1', title: 'projekte/Gartenhaus' }]);
    expect(linkCandidates('CRM/Kontakte/Anna', from, tables)).toEqual([{ appId: 'a2', tableId: 't3', title: 'Anna' }, { appId: 'a1', tableId: 't1', title: 'CRM/Kontakte/Anna' }]);
    expect(linkCandidates('Q1/2027', from, tables)).toEqual([{ appId: 'a1', tableId: 't1', title: 'Q1/2027' }]);
    expect(linkCandidates('Kontakte/Anna', from, tables)).toEqual([{ appId: 'a1', tableId: 't1', title: 'Kontakte/Anna' }]); // andere App nur mit App-Namen
  });

  it('Auflösen über Apps mit App und Tabelle; Titel mit „/“ in derselben Tabelle; fehlende Ziele fehlen', async () => {
    const { user, wiki, crm, seiten, kontakte, anna, create } = await setup();
    const q = await create(wiki, seiten.id, { [seiten.primaryFieldId]: 'Q1/2027' });
    const r = await user.wikiResolve(wiki, seiten.id, ['CRM/Kontakte/Anna Müller', 'crm/kontakte/bernd', 'Q1/2027']);
    expect(r['crm/kontakte/anna müller']).toEqual({ appId: crm, tableId: kontakte.id, id: anna.id, label: 'Anna Müller' });
    expect(r['q1/2027']).toMatchObject({ appId: wiki, tableId: seiten.id, id: q.id });
    expect(r['crm/kontakte/bernd']).toBeUndefined();
  });

  it('Rückverweise am Kontakt aus dem Wiki; Umbenennen ändert den Verweis in der anderen App mit, Anzeigetext bleibt', async () => {
    const { user, wiki, crm, seiten, inhalt, kontakte, anna, treffen } = await setup();
    expect(await user.wikiBacklinks(crm, kontakte.id, anna.id)).toEqual([{ appId: wiki, tableId: seiten.id, id: treffen.id, label: 'Treffen', place: 'Wiki › Seiten' }]);
    expect(await user.wikiReferrerCount(crm, kontakte.id, 'Anna Müller')).toBe(1);
    const r = await user.wikiRelink(crm, kontakte.id, 'Anna Müller', 'Anna Schmidt');
    expect(r).toMatchObject({ updated: 1, conflicts: 0 });
    expect(r.txIds).toHaveLength(1);
    const text = (await user.getRecord(wiki, seiten.id, treffen.id))!.values[inhalt];
    expect(text).toBe('Mit [[CRM/Kontakte/Anna Schmidt|Anna]] und [[CRM/Kontakte/Bernd]] gesprochen.');
  });

  it('Ungültige Verweise: Ziel fehlt in der anderen App; vorhandene Ziele nicht gemeldet', async () => {
    const { user, wiki, seiten, treffen } = await setup();
    const report = await user.wikiBrokenLinks();
    const mine = report.links.filter((l) => l.recordId === treffen.id);
    expect(mine).toEqual([{ appId: wiki, appName: 'Wiki', tableId: seiten.id, tableName: 'Seiten', recordId: treffen.id, label: 'Treffen', target: 'CRM/Kontakte/Bernd' }]);
    expect(report.scanned).toBeGreaterThan(1);
    expect(report.truncated).toBe(false);
  });
});
