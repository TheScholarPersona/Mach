import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { addTable, newAppDefinition, startDraft } from '@forge/studio-core';
import { ForgeService } from '../src/index.ts';

// HTML-App als Reiter einer App (ADR-0102): Einbettung, Zugriff auf die Tabellen der App, Aufräumen beim Löschen
const enc = (s: string) => new TextEncoder().encode(s);

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const base = newAppDefinition('Board-Test');
  const appId = base.app.id;
  unwrap(await designer.installApp(base));
  const { id } = unwrap(await designer.importHtmlApp({ bytes: enc('<!doctype html><title>Board</title><p>x</p>') }));
  return { designer, user, appId, id };
}

describe('HTML-App als Reiter einer App (ADR-0102)', () => {
  it('Einbetten: nur Designer, nur vorhandene App; Reiter-Name; im Journal; aufheben', async () => {
    const { designer, user, appId, id } = await setup();
    expect((await user.embedHtmlApp(id, { appId })).ok).toBe(false);
    const missing = await designer.embedHtmlApp(id, { appId: 'app_gibtsnicht00' });
    expect(!missing.ok && missing.error.code).toBe('app.missing');
    const bad = await designer.embedHtmlApp(id, { appId, mode: 'alles' as never });
    expect(!bad.ok && bad.error.code).toBe('html.embed_invalid');
    expect(!(await designer.embedHtmlApp('htm_gibtsnicht00', { appId })).ok).toBe(true);
    expect(unwrap(await designer.embedHtmlApp(id, { appId, label: '  Mein   Board ' }))).toEqual({ appId, label: 'Mein Board', mode: 'write' });
    expect((await user.embeddedHtmlApps(appId)).map((h) => [h.name, h.embed?.label])).toEqual([['Board', 'Mein Board']]);
    expect((await user.recentTransactions(5)).some((t) => t.kinds.includes('html.embed'))).toBe(true);
    expect(unwrap(await designer.embedHtmlApp(id, null))).toBeNull();
    expect(await user.embeddedHtmlApps(appId)).toEqual([]);
  });

  it('Eingebettet erreicht die HTML-App alle Tabellen ihrer App über window.forge – auch neue; „Nur lesen“ sperrt Schreiben', async () => {
    const { designer, appId, id } = await setup();
    const call = (c: unknown) => designer.htmlBridge(id, c);
    expect(unwrap(await call({ method: 'tables' }))).toEqual([]);
    unwrap(await designer.embedHtmlApp(id, { appId }));
    const tables0 = unwrap(await call({ method: 'tables' })) as { key: string; mode: string }[];
    expect(tables0.map((x) => x.mode)).toEqual(['write']);
    const key = tables0[0]!.key;
    const def = await designer.getDefinition(appId);
    const prim = def.tables[0]!.fields.find((f) => f.id === def.tables[0]!.primaryFieldId)!.key;
    unwrap(await call({ method: 'create', table: key, values: { [prim]: 'Aus dem Board' } }));
    const list = unwrap(await call({ method: 'list', table: key })) as { records: { values: Record<string, unknown> }[] };
    expect(list.records.map((r) => r.values[prim])).toEqual(['Aus dem Board']);
    // Neue Tabelle in der App: sofort erreichbar, ohne neue Freigabe
    unwrap(await designer.saveDraft(appId, unwrap(addTable(startDraft(def), 'Notizen')).def));
    const plan = unwrap(await designer.planPublish(appId));
    unwrap(await designer.publish(appId, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: plan.steps.map((x) => x.id) }));
    const tables1 = unwrap(await call({ method: 'tables' })) as { key: string; mode: string }[];
    expect(tables1.map((x) => x.mode)).toEqual(['write', 'write']);
    // Nur lesen
    unwrap(await designer.embedHtmlApp(id, { appId, mode: 'read' }));
    const ro = await call({ method: 'create', table: key, values: { [prim]: 'Nein' } });
    expect(!ro.ok && ro.error.code).toBe('bridge.read_only');
    // Eine ausdrückliche Schreibfreigabe bleibt stärker als die Einbettung „Nur lesen“
    const tbl = def.tables[0]!.id;
    unwrap(await designer.setHtmlGrants(id, [{ appId, tableId: tbl, mode: 'write' }]));
    expect((await call({ method: 'create', table: key, values: { [prim]: 'Ja' } })).ok).toBe(true);
  }, 30_000);

  it('App löschen hebt die Einbettung auf', async () => {
    const { designer, user, appId, id } = await setup();
    unwrap(await designer.embedHtmlApp(id, { appId }));
    const name = (await user.listApps()).find((a) => a.id === appId)!.name;
    unwrap(await designer.deleteApp(appId, { confirmName: name }));
    expect((await user.listHtmlApps())[0]!.embed).toBeNull();
  });
});
