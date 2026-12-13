import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { addField, aiDraftProposal, aiExtensionProposal, startDraft } from '@forge/studio-core';
import { agentName, ForgeService, type AgentProposal } from '../src/index.ts';

// Agenten-API (ADR-0060): Freigabe je Tabelle – lesen, Vorschläge mit Freigabe, schreiben; OpenAPI, Suche, Kennung des Agenten
const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', modell: 'fld_6h8j0k2l4z' };

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.6.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8')) as AppDefinition));
  unwrap(await designer.setRestApiSettings({ url: 'http://localhost:8787', token: 'x'.repeat(24), enabled: true, grants: [{ appId: APP, tableId: FZ, mode: 'propose' }, { appId: APP, tableId: HA, mode: 'read' }] }));
  const vw = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-VW 1', fld_3n9v0r2k1a: 'Volkswagen' } as never });
  if (!vw.ok) throw new Error(vw.error.message);
  const call = (c: Record<string, unknown>) => designer.apiBridge({ agent: 'Mein Agent', ...c });
  return { designer, user, call, vw: vw.record! };
}

describe('Agenten-API (ADR-0060)', () => {
  it('MCP (ADR-0079): „propose“ macht auch bei Schreibfreigabe einen Vorschlag; ohne Schreibrecht abgelehnt', async () => {
    const { designer, user, call } = await setup();
    unwrap(await designer.setRestApiSettings({ url: 'http://localhost:8787', token: 'x'.repeat(24), enabled: true, grants: [{ appId: APP, tableId: FZ, mode: 'write' }, { appId: APP, tableId: HA, mode: 'read' }] }));
    const r = unwrap(await call({ method: 'create', table: 'fahrzeuge', values: { kennzeichen: 'B-MC 1', hersteller: 'Tesla' }, reason: 'aus dem Chat', propose: true })) as { proposal: AgentProposal };
    expect(r.proposal).toMatchObject({ status: 'pending', method: 'create' });
    expect((await user.query(APP, { tableId: FZ, search: 'B-MC' })).total).toBe(0);
    const ro = await call({ method: 'create', table: 'halter', values: { name: 'X' }, propose: true });
    expect(!ro.ok && ro.error.code).toBe('bridge.read_only');
    const bad = await call({ method: 'tables', propose: 'ja' });
    expect(!bad.ok && bad.error.code).toBe('bridge.invalid');
    // ohne „propose“ wird bei Schreibfreigabe direkt geschrieben (wie bisher)
    unwrap(await call({ method: 'create', table: 'fahrzeuge', values: { kennzeichen: 'B-MC 2', hersteller: 'Tesla' } }));
    expect((await user.query(APP, { tableId: FZ, search: 'B-MC' })).total).toBe(1);
  });

  it('OpenAPI 3.1 beschreibt nur freigegebene Tabellen; Schreibpfade nur bei Vorschlägen oder Schreiben', async () => {
    const { call } = await setup();
    const doc = unwrap(await call({ method: 'describe' })) as { openapi: string; info: { version: string }; paths: Record<string, Record<string, unknown>>; components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> } };
    expect([doc.openapi, doc.info.version]).toEqual(['3.1.0', '0.6.0']);
    expect(Object.keys(doc.paths)).toEqual(['/api', '/api/_search', '/api/_proposals', '/api/_proposals/{id}', '/api/fahrzeuge', '/api/fahrzeuge/{id}', '/api/halter', '/api/halter/{id}']);
    expect(Object.keys(doc.paths['/api/fahrzeuge']!)).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths['/api/halter']!)).toEqual(['get']); // nur lesen
    expect(Object.keys(doc.paths['/api/fahrzeuge/{id}']!)).toEqual(['get', 'patch', 'delete']);
    expect(doc.components.schemas.T_fahrzeuge_values!.required).toEqual(['kennzeichen', 'hersteller']);
    expect(doc.components.schemas.T_fahrzeuge_values!.properties!.kaufpreis).toMatchObject({ type: ['string', 'null'], pattern: '^-?\\d+(\\.\\d+)?$' });
    expect(JSON.stringify(doc)).not.toContain('tbl_'); // keine internen IDs
  });

  it('Vorschlag statt Ausführung: geprüft, mit Begründung und Agent; erst nach Freigabe ausgeführt, mit Rückgängig', async () => {
    const { user, call } = await setup();
    const bad = await call({ method: 'create', table: 'fahrzeuge', values: { kennzeichen: 'B-KI 1' } });
    expect(!bad.ok && bad.error.code).toBe('record.invalid'); // Pflichtfeld fehlt – sofort gemeldet
    const r = unwrap(await call({ method: 'create', table: 'fahrzeuge', values: { kennzeichen: 'B-KI 1', hersteller: 'Tesla' }, reason: 'Aus der Rechnung vom 3.12.' })) as { proposal: AgentProposal };
    expect(r.proposal).toMatchObject({ status: 'pending', agent: 'mein-agent', method: 'create', tableName: 'Fahrzeuge', reason: 'Aus der Rechnung vom 3.12.' });
    expect((await user.query(APP, { tableId: FZ, search: 'B-KI' })).total).toBe(0); // noch nicht ausgeführt
    const done = unwrap(await user.decideProposal(r.proposal.id, 'approve'));
    expect(done.status).toBe('approved');
    const rec = (await user.getRecord(APP, FZ, done.resultId!))!;
    expect(rec.values[F.kz]).toBe('B-KI 1');
    expect((await user.recordHistory(APP, FZ, rec.id)).entries[0]!.actor).toBe('api:mein-agent');
    const again = await user.decideProposal(r.proposal.id, 'reject');
    expect(!again.ok && again.error.code).toBe('proposal.decided'); // schon entschieden
    unwrap(await user.undo(done.txId!));
    expect(await user.getRecord(APP, FZ, rec.id)).toBeNull();
    // Agent fragt den Status ab – sieht nur eigene Vorschläge
    expect(unwrap(await call({ method: 'proposal', id: r.proposal.id }))).toMatchObject({ status: 'approved', resultId: rec.id });
    expect((await user.apiBridge({ agent: 'anderer', method: 'proposal', id: r.proposal.id })).ok).toBe(false);
  });

  it('Ändern und Löschen als Vorschlag; Ablehnen mit Notiz; Ändern greift auf den aktuellen Stand', async () => {
    const { user, call, vw } = await setup();
    const upd = unwrap(await call({ method: 'update', table: 'fahrzeuge', id: vw.id, values: { modell: 'ID.3' } })) as { proposal: AgentProposal };
    expect(upd.proposal.recordLabel).toBe('M-VW 1');
    const del = unwrap(await call({ method: 'remove', table: 'fahrzeuge', id: vw.id })) as { proposal: AgentProposal };
    // Zwischenzeitlich ändert der Mensch etwas anderes – der Vorschlag gilt trotzdem
    const cur = (await user.getRecord(APP, FZ, vw.id))!;
    await user.execute({ type: 'record.update', appId: APP, tableId: FZ, recordId: vw.id, patch: { fld_3n9v0r2k1a: 'VW' } as never, expectedVersion: cur.version });
    unwrap(await user.decideProposal(upd.proposal.id, 'approve'));
    expect((await user.getRecord(APP, FZ, vw.id))!.values[F.modell]).toBe('ID.3');
    expect(unwrap(await user.decideProposal(del.proposal.id, 'reject', 'Fahrzeug bleibt'))).toMatchObject({ status: 'rejected', message: 'Fahrzeug bleibt' });
    expect(await user.getRecord(APP, FZ, vw.id)).not.toBeNull();
    expect((await user.listProposals({ pendingOnly: true }))).toEqual([]);
  });

  it('Lesen-Freigabe bleibt lesend; Suche über freigegebene Tabellen; HTML-Apps haben keine Agenten-Methoden', async () => {
    const { designer, user, call } = await setup();
    const w = await call({ method: 'create', table: 'halter', values: { name: 'X' } });
    expect(!w.ok && w.error.code).toBe('bridge.read_only');
    await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { fld_7c9v1b3n5m: 'Volker Wagner' } as never });
    const hits = unwrap(await call({ method: 'search', options: { search: 'volk' } })) as { table: string; total: number }[];
    expect(hits.map((h) => [h.table, h.total])).toEqual([['fahrzeuge', 1], ['halter', 1]]);
    expect((await call({ method: 'search' })).ok).toBe(false);
    // Ohne REST (HTML-Apps) gibt es diese Methoden nicht
    const html = unwrap(await designer.importHtmlApp({ bytes: new TextEncoder().encode('<!doctype html><title>t</title><p>x</p>'), fileName: 't.html' }));
    unwrap(await designer.setHtmlGrants(html.id, [{ appId: APP, tableId: FZ, mode: 'read' }]));
    expect((await designer.htmlBridge(html.id, { method: 'describe' })).ok).toBe(false);
  });

  it('Kennung des Agenten wird bereinigt', () => {
    expect([agentName('Mein Agent!'), agentName(''), agentName(undefined), agentName('a'.repeat(60)).length]).toEqual(['mein-agent', 'relay', 'relay', 40]);
  });
  it('App-Entwurf als Vorschlag (ADR-0080): nur mit Einstellung, geprüft, angelegt erst nach Freigabe durch den Designer', async () => {
    const { designer, user } = await setup();
    const draft = aiDraftProposal({ name: 'Lesezeichen', tables: [{ name: 'Lesezeichen', fields: [{ label: 'Titel', type: 'text' }, { label: 'Adresse', type: 'url' }] }] });
    if (!draft.ok) throw new Error(draft.error.message);
    const input = { definition: draft.value.definition, summary: draft.value.inhalt, agent: 'LM Studio', reason: 'Für die Recherche' };
    const off = await designer.proposeAiApp(input);
    expect(!off.ok && off.error.code).toBe('proposal.app_drafts_off');
    const s = await designer.restApiSettings();
    unwrap(await designer.setRestApiSettings({ ...s, appDrafts: true }));
    expect((await designer.restApiSettings()).appDrafts).toBe(true);
    expect((await designer.proposeAiApp({ ...input, reason: ' ' })).ok).toBe(false);
    const broken = await designer.proposeAiApp({ ...input, definition: { formatVersion: 1 } });
    expect(!broken.ok && broken.error.code).toBe('publish.invalid');
    const { proposal } = unwrap(await designer.proposeAiApp(input));
    expect(proposal).toMatchObject({ method: 'app', status: 'pending', agent: 'lm-studio', tableName: 'Lesezeichen', reason: 'Für die Recherche' });
    expect(proposal.summary!.some((i) => i.art === 'table' && i.name === 'Lesezeichen')).toBe(true);
    expect((await designer.listApps()).some((a) => a.name === 'Lesezeichen')).toBe(false);
    const dup = await designer.proposeAiApp(input);
    expect(dup.ok).toBe(true); // noch nicht angelegt – zwei offene Vorschläge sind erlaubt, der zweite scheitert bei der Freigabe
    const denied = await user.decideProposal(proposal.id, 'approve');
    expect(denied.ok && denied.value.status).toBe('failed'); // nur Designer legen Apps an
    const { proposal: p2 } = unwrap(await designer.proposeAiApp(input)) as { proposal: AgentProposal };
    const done = unwrap(await designer.decideProposal(p2.id, 'approve'));
    expect([done.status, !!done.resultId, done.txId]).toEqual(['approved', true, undefined]);
    expect((await designer.listApps()).some((a) => a.name === 'Lesezeichen')).toBe(true);
    const again = await designer.proposeAiApp(input);
    expect(!again.ok && again.error.code).toBe('publish.app_exists');
    const mine = unwrap(await designer.apiBridge({ agent: 'LM Studio', method: 'proposal', id: p2.id })) as Record<string, unknown>;
    expect(mine).toMatchObject({ method: 'app', app: 'Lesezeichen', status: 'approved' });
  });
  it('App-Ergänzung als Vorschlag (ADR-0081): nur freigegebene Apps, nur Hinzufügen, veröffentlicht erst nach Freigabe, nicht bei geänderter App', async () => {
    const { designer, user } = await setup();
    const s = await designer.restApiSettings();
    const off = await designer.aiExtensionBase('Fahrzeugverwaltung');
    expect(!off.ok && off.error.code).toBe('proposal.app_drafts_off');
    unwrap(await designer.setRestApiSettings({ ...s, appDrafts: true }));
    const base = unwrap(await designer.aiExtensionBase('fahrzeugverwaltung'));
    expect(base.appId).toBe(APP);
    expect((await designer.aiExtensionBase('Gibt es nicht')).ok).toBe(false);
    const ext = aiExtensionProposal({ name: 'x', tables: [{ name: 'Fahrzeuge', fields: [{ label: 'Farbe', type: 'text' }] }] }, base.definition);
    if (!ext.ok) throw new Error(ext.error.message);
    const input = { appId: APP, definition: ext.value.definition, summary: ext.value.inhalt, agent: 'LM Studio', reason: 'Farbe fehlt' };
    // Löschen ist keine Ergänzung
    const lossy = structuredClone(ext.value.definition);
    lossy.tables = lossy.tables.filter((t) => t.id !== HA);
    lossy.relations = [];
    const bad = await designer.proposeAiAppExtension({ ...input, definition: lossy });
    expect(bad.ok).toBe(false);
    const { proposal } = unwrap(await designer.proposeAiAppExtension(input));
    expect(proposal).toMatchObject({ method: 'extend', status: 'pending', appId: APP, tableName: 'Fahrzeugverwaltung', baseRevision: base.definition.app.revision });
    expect((await designer.getDefinition(APP)).tables.find((t) => t.id === FZ)!.fields.some((f) => f.label === 'Farbe')).toBe(false);
    const asUser = await user.decideProposal(proposal.id, 'approve');
    expect(asUser.ok && asUser.value.status).toBe('failed');
    const { proposal: p2 } = unwrap(await designer.proposeAiAppExtension(input));
    const done = unwrap(await designer.decideProposal(p2.id, 'approve'));
    expect([done.status, done.resultId]).toEqual(['approved', APP]);
    const after = await designer.getDefinition(APP);
    expect(after.app.revision).toBe(base.definition.app.revision + 1);
    expect(after.tables.find((t) => t.id === FZ)!.fields.some((f) => f.label === 'Farbe')).toBe(true);
    // Vorschlag auf alter Revision wird nicht ausgeführt
    const seats = unwrap(aiExtensionProposal({ name: 'x', tables: [{ name: 'Fahrzeuge', fields: [{ label: 'Sitze', type: 'integer' }] }] }, after));
    const { proposal: p3 } = unwrap(await designer.proposeAiAppExtension({ ...input, definition: seats.definition, summary: seats.inhalt }));
    const next = unwrap(addField(startDraft(after), FZ, { label: 'Notiz', type: 'text' })).def;
    unwrap(await designer.saveDraft(APP, next));
    const plan = unwrap(await designer.planPublish(APP));
    unwrap(await designer.publish(APP, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: [] }));
    const stale = unwrap(await designer.decideProposal(p3.id, 'approve'));
    expect([stale.status, stale.code, stale.message]).toEqual(['failed', 'proposal.app_changed', 'Die App wurde seit dem Vorschlag geändert – die KI soll die Ergänzung neu vorschlagen']);
  });
});
