import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppTemplate } from '@forge/definition';
import { clock } from '@forge/event-engine';
import { ForgeService } from '../src/index.ts';
import { parseStoredPlan } from '../src/eventflow.ts';

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const t = JSON.parse(readFileSync(new URL('../../../schema/templates/eventflow.forgetemplate.json', import.meta.url), 'utf8')) as AppTemplate;
  const appId = unwrap(await designer.installTemplate(t, { withData: true })).appId;
  unwrap(await user.eventflowDemo(appId));
  const snap = async () => unwrap(await user.eventflow(appId));
  const s = await snap();
  const id = (title: string) => s.items.find((i) => i.title === title)!.id;
  const res = (name: string) => s.resources.find((r) => r.name === name)!.id;
  return { user, appId, snap, id, res };
}

const times = (p: { slots: Record<string, { present: boolean; start: number }> }, id: (t: string) => string, titles: string[]) => Object.fromEntries(titles.map((t) => [t, p.slots[id(t)]!.present ? clock(p.slots[id(t)]!.start) : 'entfällt']));

describe('EVENTFLOW im Dienst (ADR-0101)', () => {
  it('Beispiel Hochzeit: Basisplan ohne Warnungen, Porträts laufen, Uhr steht auf 16:45', async () => {
    const { snap } = await setup();
    const s = await snap();
    expect(s.event.simulated).toBe(true);
    expect(clock(s.event.now)).toBe('16:45');
    expect(s.event.revision).toBe(1);
    expect(s.items.map((i) => [i.title, i.state, clock(i.start!)])).toEqual([
      ['Porträts', 'active', '16:00'],
      ['Gruppenfotos', 'planned', '17:00'],
      ['Rede des Brautvaters', 'planned', '17:30'],
      ['Abendessen', 'planned', '18:00'],
      ['Spiel', 'planned', '19:30'],
      ['Torte', 'planned', '20:00'],
      ['Erster Tanz', 'planned', '21:00'],
    ]);
    expect(s.alerts).toEqual([]);
  });

  it('T01: Meldung „45 Min. Rest“ + weitere Rede → Vorschlag hält Abendessen und Tanz, Freigabe schreibt Revision 2 mit Anweisungen', async () => {
    const { user, appId, snap, id, res } = await setup();
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Porträts'), minutes: 45 }));
    const extra = unwrap(await user.eventflowRequest(appId, { title: 'Rede des Trauzeugen', minutes: 10, resourceIds: [res('Brautpaar'), res('DJ'), res('Trauzeuge')], afterIds: [id('Rede des Brautvaters')], beforeIds: [id('Spiel')] })).id;
    const s = await snap();
    expect(s.event.facts).toBe(2);
    expect(s.alerts.map((a) => a.kind)).toContain('conflict');
    expect(s.alerts.map((a) => a.kind)).toContain('pending_request');
    const p = unwrap(await user.eventflowPropose(appId, { include: [extra] }));
    expect(p.status === 'optimal' || p.status === 'feasible').toBe(true);
    const best = p.plans[0]!;
    expect(best.violations).toEqual([]);
    const idx = (t: string) => (t === 'Rede des Trauzeugen' ? extra : id(t));
    expect(times(best, idx, ['Gruppenfotos', 'Abendessen', 'Rede des Brautvaters', 'Rede des Trauzeugen', 'Spiel', 'Torte', 'Erster Tanz'])).toEqual({
      Gruppenfotos: '17:30',
      Abendessen: '18:00',
      'Rede des Brautvaters': '19:30',
      'Rede des Trauzeugen': '19:45',
      Spiel: '19:55',
      Torte: '20:25',
      'Erster Tanz': '21:00',
    });
    expect(best.comparison.fixed.find((f) => f.id === id('Erster Tanz'))!.slack).toBe(5);
    const r = unwrap(await user.eventflowApprove(appId, { baseRevision: p.baseRevision, factsVersion: p.factsVersion, include: p.include, slots: best.slots, expiresAtMs: p.expiresAtMs, clientOpId: 'freigabe-1' }));
    expect(r.revision).toBe(2);
    expect(r.instructions).toBeGreaterThan(0);
    const after = await snap();
    expect(after.event.revision).toBe(2);
    expect(after.items.find((i) => i.id === extra)!.state).toBe('planned');
    expect(clock(after.items.find((i) => i.title === 'Spiel')!.start!)).toBe('19:55');
    expect(after.revisions[0]!.number).toBe(2);
    expect(after.alerts.filter((a) => a.kind === 'conflict')).toEqual([]);
    // Abendessen und Tanz sind unverändert → keine Anweisung dafür
    expect(after.instructions.some((i) => i.item === id('Abendessen') || i.item === id('Erster Tanz'))).toBe(false);
    expect(after.instructions.every((i) => i.status === 'open' && i.revision === 2)).toBe(true);
    // Bestätigen
    const first = after.instructions[0]!;
    unwrap(await user.eventflowAcknowledge(appId, first.id));
    expect((await snap()).instructions.find((i) => i.id === first.id)!.status).toBe('acknowledged');
    expect((await user.eventflowAcknowledge(appId, first.id)).ok).toBe(false);
    // T03: dieselbe Freigabe erneut (gleicher Schlüssel) wirkt nicht noch einmal
    const again = await user.eventflowApprove(appId, { baseRevision: p.baseRevision, factsVersion: p.factsVersion, include: p.include, slots: best.slots, clientOpId: 'freigabe-1' });
    expect(again.ok).toBe(false);
    expect((await snap()).event.revision).toBe(2);
  });

  it('T04: Freigabe auf veraltetem Stand wird abgelehnt und schreibt nichts', async () => {
    const { user, appId, snap, id } = await setup();
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Porträts'), minutes: 45 }));
    const p = unwrap(await user.eventflowPropose(appId));
    // neue Meldung nach der Berechnung
    unwrap(await user.eventflowAct(appId, { kind: 'extend', itemId: id('Porträts'), minutes: 5 }));
    const r = await user.eventflowApprove(appId, { baseRevision: p.baseRevision, factsVersion: p.factsVersion, slots: p.plans[0]!.slots });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('eventflow.stale');
    const s = await snap();
    expect(s.event.revision).toBe(1);
    expect(clock(s.items.find((i) => i.title === 'Gruppenfotos')!.start!)).toBe('17:00');
  });

  it('T02: Übergang von 5 Min. vor dem Abendessen → unlösbar mit Kette der Gründe', async () => {
    const { user, appId, id } = await setup();
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Porträts'), minutes: 45 }));
    // Übergang direkt im Datensatz setzen (Stammdaten, wie im Formular)
    const def = await user.getDefinition(appId);
    const pp = def.tables.find((t) => t.key === 'programm')!;
    const rec = (await user.query(appId, { tableId: pp.id, limit: 50 })).records.find((r) => r.id === id('Abendessen'))!;
    const upd = await user.execute({ type: 'record.update', appId, tableId: pp.id, recordId: rec.id, expectedVersion: rec.version, patch: { [pp.fields.find((f) => f.key === 'uebergang')!.id]: 5 } });
    expect(upd.ok).toBe(true);
    const p = unwrap(await user.eventflowPropose(appId));
    expect(p.status).toBe('infeasible');
    const c = p.conflicts.find((x) => x.code === 'fixed_late')!;
    expect(c.id).toBe(id('Abendessen'));
    expect(clock(c.earliest!)).toBe('18:05');
  });

  it('Zwei feste Zeiten nicht haltbar: die Erklärung nennt die Ursache (Abendessen frühestens 18:55), nicht die Folge', async () => {
    const { user, appId, id } = await setup();
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Porträts'), minutes: 100 }));
    const p = unwrap(await user.eventflowPropose(appId));
    expect(p.status).toBe('infeasible');
    expect(p.conflicts).toHaveLength(1);
    const c = p.conflicts[0]!;
    expect([c.code, c.id, clock(c.earliest!)]).toEqual(['fixed_late', id('Abendessen'), '18:55']);
    expect(c.chain).toEqual([id('Porträts'), id('Gruppenfotos'), id('Abendessen')]);
  });

  it('Wege: Wegzeit zwischen Orten verschiebt den Punkt (Grund „Weg“); fehlender Weg ist ein Konflikt, kein stilles Ignorieren', async () => {
    const { user, appId, id, res } = await setup();
    const def = await user.getDefinition(appId);
    const tbl = (key: string) => def.tables.find((t) => t.key === key)!;
    const fld = (t: string, k: string) => tbl(t).fields.find((f) => f.key === k)!.id;
    const setPlace = async (title: string, place: string) => {
      const rec = (await user.query(appId, { tableId: tbl('programm').id, limit: 50 })).records.find((r) => r.id === id(title))!;
      expect((await user.execute({ type: 'record.update', appId, tableId: tbl('programm').id, recordId: rec.id, expectedVersion: rec.version, patch: { [fld('programm', 'ort')]: place } })).ok).toBe(true);
    };
    await setPlace('Abendessen', 'Saal');
    await setPlace('Spiel', 'saal ');
    await setPlace('Rede des Brautvaters', 'Terrasse');
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Porträts'), minutes: 45 }));
    // ohne Weg: Rede (Terrasse) und Abendessen/Spiel (Saal) teilen das Brautpaar → nicht planbar
    const none = unwrap(await user.eventflowPropose(appId));
    expect(none.status).toBe('infeasible');
    const add = await user.execute({ type: 'record.create', appId, tableId: tbl('wege').id, values: { [fld('wege', 'von')]: 'Saal', [fld('wege', 'nach')]: 'Terrasse', [fld('wege', 'minuten')]: 5 } });
    expect(add.ok).toBe(true);
    const p = unwrap(await user.eventflowPropose(appId));
    expect(p.status === 'optimal' || p.status === 'feasible').toBe(true);
    const best = p.plans[0]!;
    expect(best.violations).toEqual([]);
    expect(clock(best.slots[id('Rede des Brautvaters')]!.start)).toBe('19:35');
    expect(clock(best.slots[id('Spiel')]!.start)).toBe('19:55');
    expect(best.comparison.changes.find((c) => c.id === id('Rede des Brautvaters'))!.reason.kind).toBe('travel');
    expect(best.comparison.fixed.find((f) => f.id === id('Erster Tanz'))!.slack).toBe(5);
    // Anfrage mit Ort
    const q = unwrap(await user.eventflowRequest(appId, { title: 'Sektempfang', minutes: 10, resourceIds: [res('Brautpaar')], afterIds: [id('Torte')], beforeIds: [id('Erster Tanz')], optional: true, place: 'Terrasse' }));
    expect((await user.eventflow(appId)).ok && unwrap(await user.eventflow(appId)).items.find((i) => i.id === q.id)!.zone).toBe('Terrasse');
  });

  it('Simulierte Uhr: vorstellen verändert „jetzt“, nicht den Faktenstand; echte Uhr zurück', async () => {
    const { user, appId, snap } = await setup();
    const f = (await snap()).event.facts;
    unwrap(await user.eventflowClock(appId, 17 * 60 + 5));
    let s = await snap();
    expect([clock(s.event.now), s.event.simulated, s.event.facts]).toEqual(['17:05', true, f]);
    // Gruppenfotos (17:00) hätten schon beginnen sollen
    expect(s.alerts.some((a) => a.kind === 'late_start')).toBe(true);
    expect((await user.eventflowClock(appId, 1440)).ok).toBe(false);
    unwrap(await user.eventflowClock(appId, null));
    s = await snap();
    expect(s.event.simulated).toBe(false);
  });

  it('Was-wäre-wenn: Wunsch „Spiel nicht vor 19:50“ verschiebt Spiel und Torte, feste Punkte bleiben; Wünsche für feste Punkte werden ignoriert', async () => {
    const { user, appId, id } = await setup();
    const p = unwrap(await user.eventflowPropose(appId, { pins: { [id('Spiel')]: 19 * 60 + 50, [id('Abendessen')]: 19 * 60 } }));
    expect(p.pins).toEqual({ [id('Spiel')]: 19 * 60 + 50 });
    const best = p.plans[0]!;
    expect(best.violations).toEqual([]);
    expect([clock(best.slots[id('Spiel')]!.start), clock(best.slots[id('Torte')]!.start), clock(best.slots[id('Abendessen')]!.start)]).toEqual(['19:50', '20:20', '18:00']);
    expect(best.comparison.changes.find((c) => c.id === id('Spiel'))!.reason.kind).toBe('earliest');
    // Wunsch zu spät für den festen Tanz → Blocker
    const late = unwrap(await user.eventflowPropose(appId, { pins: { [id('Spiel')]: 20 * 60 + 10 } }));
    expect(late.status).toBe('infeasible');
  });

  it('Gespeicherte Vorschläge: auf einem Gerät ablegen, auf einem anderen freigeben; ersetzt, veraltet, verworfen, unlesbar', async () => {
    const { user, appId, snap, id } = await setup();
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Porträts'), minutes: 45 }));
    const p = unwrap(await user.eventflowPropose(appId));
    const plan = p.plans[0]!;
    const save = () => user.eventflowSaveProposal(appId, { baseRevision: p.baseRevision, factsVersion: p.factsVersion, include: p.include, pins: p.pins, slots: plan.slots });
    const first = unwrap(await save());
    const second = unwrap(await save());
    let s = await snap();
    // der ältere ist ersetzt, nur der neue ist offen und gültig (bis zum nächsten betroffenen Beginn 17:00, höchstens 10 Min.)
    expect(s.stored.map((x) => [x.id, x.stale, clock(x.expires!)])).toEqual([[second.id, null, '16:55']]);
    expect(s.stored[0]!.changes.find((c) => c.title === 'Spiel')!.to).toBe(19 * 60 + 45);
    // zweites Gerät: eigene Sitzung, nur die ID des Vorschlags
    const r = unwrap(await user.eventflowApproveStored(appId, { proposalId: second.id }));
    expect(r.revision).toBe(2);
    s = await snap();
    expect(s.event.revision).toBe(2);
    expect(s.stored).toEqual([]);
    expect(clock(s.items.find((i) => i.title === 'Spiel')!.start!)).toBe('19:45');
    expect(first.id).not.toBe(second.id);
    // veraltet: nach einer neuen Meldung nicht mehr freigebbar, aber sichtbar mit Grund
    const p2 = unwrap(await user.eventflowPropose(appId));
    const third = unwrap(await user.eventflowSaveProposal(appId, { baseRevision: p2.baseRevision, factsVersion: p2.factsVersion, slots: p2.plans[0]!.slots }));
    unwrap(await user.eventflowRequest(appId, { title: 'Toast', minutes: 5, optional: true }));
    s = await snap();
    expect(s.stored.find((x) => x.id === third.id)!.stale).toBe('facts');
    const stale = await user.eventflowApproveStored(appId, { proposalId: third.id });
    expect(!stale.ok && stale.error.code).toBe('eventflow.stale');
    expect((await snap()).event.revision).toBe(2);
    // abgelaufen: Uhr über das Ende der Gültigkeit stellen
    const p3 = unwrap(await user.eventflowPropose(appId));
    const fourth = unwrap(await user.eventflowSaveProposal(appId, { baseRevision: p3.baseRevision, factsVersion: p3.factsVersion, slots: p3.plans[0]!.slots }));
    unwrap(await user.eventflowClock(appId, 16 * 60 + 58));
    expect((await snap()).stored.find((x) => x.id === fourth.id)!.stale).toBe('expired');
    const exp = await user.eventflowApproveStored(appId, { proposalId: fourth.id });
    expect(!exp.ok && exp.error.code).toBe('eventflow.expired');
    // verwerfen
    unwrap(await user.eventflowDiscardProposal(appId, fourth.id));
    expect((await snap()).stored.some((x) => x.id === fourth.id)).toBe(false);
    // ungültiger Plan wird nicht gespeichert
    const bad = await user.eventflowSaveProposal(appId, { baseRevision: p3.baseRevision, factsVersion: p3.factsVersion, slots: { [id('Spiel')]: { start: 18 * 60, end: 18 * 60 + 30 } } });
    expect(bad.ok).toBe(false);
  });

  it('Plan-JSON wird nur gelesen, nie ausgeführt: fremde Felder und falsche Typen ergeben „unlesbar“', () => {
    expect(parseStoredPlan('{"v":1,"include":[],"slots":{"a":{"present":true,"start":1,"end":2}},"changes":[]}')).not.toBeNull();
    expect(parseStoredPlan('{"v":2,"include":[],"slots":{},"changes":[]}')).toBeNull();
    expect(parseStoredPlan('{"v":1,"include":[],"slots":{"a":{"present":"ja","start":1,"end":2}},"changes":[]}')).toBeNull();
    expect(parseStoredPlan('kein json')).toBeNull();
    expect(parseStoredPlan(42)).toBeNull();
  });

  it('Wächter: Start erst nach den Vorgängern; Plan geändert ohne Freigabe nicht möglich; Absagen braucht Zustimmung', async () => {
    const { user, appId, snap, id } = await setup();
    const early = await user.eventflowAct(appId, { kind: 'start', itemId: id('Gruppenfotos') });
    expect(early.ok).toBe(false);
    unwrap(await user.eventflowAct(appId, { kind: 'complete', itemId: id('Porträts') }));
    unwrap(await user.eventflowAct(appId, { kind: 'start', itemId: id('Gruppenfotos') }));
    const s = await snap();
    expect(s.items.find((i) => i.title === 'Porträts')!.state).toBe('done');
    expect(s.items.find((i) => i.title === 'Gruppenfotos')!.state).toBe('active');
    expect((await user.eventflowAct(appId, { kind: 'cancel', itemId: id('Torte') })).ok).toBe(false);
    unwrap(await user.eventflowAct(appId, { kind: 'cancel', itemId: id('Torte'), consent: true, reason: 'Konditorei' }));
    expect((await snap()).items.find((i) => i.title === 'Torte')!.state).toBe('cancelled');
    // Wiederholung derselben Meldung (gleicher Schlüssel) zählt nur einmal
    const f = (await snap()).event.facts;
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Gruppenfotos'), minutes: 20, clientOpId: 'm-1' }));
    unwrap(await user.eventflowAct(appId, { kind: 'forecast', itemId: id('Gruppenfotos'), minutes: 20, clientOpId: 'm-1' }));
    expect((await snap()).event.facts).toBe(f + 1);
    // Beispiel nur in leere App
    expect((await user.eventflowDemo(appId)).ok).toBe(false);
  });
});
