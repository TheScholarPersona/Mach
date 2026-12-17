import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService } from '../src/index.ts';

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/wiki.forgetemplate.json', import.meta.url), 'utf8'));
  const { appId } = unwrap(await designer.installTemplate(tpl, { withData: true }));
  const def = (await designer.getDefinition(appId))!;
  const t = def.tables[0]!;
  const content = t.fields.find((f) => f.type === 'long_text')!.id;
  const rows = (await user.query(appId, { tableId: t.id, limit: 100 })).records;
  const byTitle = (s: string) => rows.find((r) => r.values[t.primaryFieldId] === s)!;
  return { user, appId, tableId: t.id, titleField: t.primaryFieldId, content, byTitle };
}

describe('Wiki (Stufe G1)', () => {
  it('Verweise auflösen (ohne Groß/klein), fehlende Seiten fehlen', async () => {
    const { user, appId, tableId, byTitle } = await setup();
    const r = await user.wikiResolve(appId, tableId, ['projekt gartenhaus', '  Rezepte ', 'Ideen für 2027']);
    expect(r).toEqual({ 'projekt gartenhaus': { appId, tableId, id: byTitle('Projekt Gartenhaus').id, label: 'Projekt Gartenhaus' }, rezepte: { appId, tableId, id: byTitle('Rezepte').id, label: 'Rezepte' } }); // App und Tabelle seit ADR-0094
  });

  it('Rückverweise: wer zeigt auf diese Seite (nicht sich selbst, nicht aus Code)', async () => {
    const { user, appId, tableId, byTitle } = await setup();
    expect((await user.wikiBacklinks(appId, tableId, byTitle('Projekt Gartenhaus').id)).map((x) => x.label)).toEqual(['Einkaufsliste Baumarkt', 'Startseite']);
    expect((await user.wikiBacklinks(appId, tableId, byTitle('Startseite').id)).map((x) => x.label)).toEqual(['Projekt Gartenhaus']);
    expect(await user.wikiBacklinks(appId, tableId, byTitle('Einkaufsliste Baumarkt').id)).toEqual([{ appId, tableId, id: byTitle('Projekt Gartenhaus').id, label: 'Projekt Gartenhaus' }]);
  });

  it('Umbenennen: Verweise mitändern über Commands (Journal, Rückgängig je Seite), Anzeigetext bleibt', async () => {
    const { user, appId, tableId, titleField, content, byTitle } = await setup();
    const g = byTitle('Projekt Gartenhaus');
    expect((await user.execute({ type: 'record.update', appId, tableId, recordId: g.id, patch: { [titleField]: 'Gartenhaus 2027' }, expectedVersion: g.version })).ok).toBe(true);
    expect(await user.wikiReferrerCount(appId, tableId, 'Projekt Gartenhaus')).toBe(2);
    const r = await user.wikiRelink(appId, tableId, 'Projekt Gartenhaus', 'Gartenhaus 2027');
    expect([r.updated, r.conflicts, r.txIds.length]).toEqual([2, 0, 2]);
    const start = (await user.getRecord(appId, tableId, byTitle('Startseite').id))!;
    expect(start.values[content]).toContain('`[[Projekt Gartenhaus]]` → [[Gartenhaus 2027]]'); // Code bleibt unverändert
    expect((await user.wikiBacklinks(appId, tableId, g.id)).map((x) => x.label)).toEqual(['Einkaufsliste Baumarkt', 'Startseite']);
    // Rückgängig einer Seite stellt deren alten Text wieder her
    expect((await user.undo(r.txIds[0]!)).ok).toBe(true);
    expect(await user.wikiReferrerCount(appId, tableId, 'Projekt Gartenhaus')).toBe(1);
  });
});
