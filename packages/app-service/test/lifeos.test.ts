import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';

// Life OS (ADR-0058): Vorlage installieren und typische Abläufe über den Dienst
async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const template = JSON.parse(readFileSync(new URL('../../../schema/templates/lifeos.forgetemplate.json', import.meta.url), 'utf8'));
  const inst = unwrap(await designer.installTemplate(template, { withData: true }));
  const def: AppDefinition = await user.getDefinition(inst.appId);
  // Tabellen und Felder über ihre Schlüssel (die Vorlage vergibt beim Installieren neue IDs)
  const T = (key: string) => def.tables.find((t) => t.key === key)!;
  const F = (table: string, key: string) => T(table).fields.find((f) => f.key === key)!.id;
  const opt = (table: string, key: string, label: string) => (T(table).fields.find((f) => f.key === key)!.options!.choices as { id: string; label: string }[]).find((c) => c.label === label)!.id;
  const create = async (table: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: inst.appId, tableId: T(table).id, values: Object.fromEntries(Object.entries(values).map(([k, v]) => [F(table, k), v])) as never });
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message} ${JSON.stringify(r.fieldIssues ?? [])}`);
    await user.automationsIdle();
    return (await user.getRecord(inst.appId, T(table).id, r.record!.id))!;
  };
  const areas = (await user.query(inst.appId, { tableId: T('lebensbereiche').id, orderBy: [{ fieldId: F('lebensbereiche', 'reihenfolge'), dir: 'asc' }] })).records;
  return { inst, user, def, T, F, opt, create, areas };
}

describe('Life OS (ADR-0058)', () => {
  it('Installation legt die zwölf Lebensbereiche in vier Säulen an', async () => {
    const { inst, areas, F, opt } = await setup();
    expect(inst.records).toBe(12);
    expect(areas.map((a) => a.values[F('lebensbereiche', 'name')])).toEqual(['Körperliche Gesundheit', 'Mentale Gesundheit', 'Energie & Erholung', 'Karriere & Business', 'Vermögen & Finanzen', 'Sinn & Wachstum', 'Hobbys & Kreativität', 'Reisen & Abenteuer', 'Lebensstil & Zuhause', 'Liebe & Partnerschaft', 'Familie', 'Freunde & Gemeinschaft']);
    expect(areas.filter((a) => a.values[F('lebensbereiche', 'saeule')] === opt('lebensbereiche', 'saeule', 'Liebe'))).toHaveLength(3);
  });

  it('Bewertung 0–100 mit Verlauf; Zufriedenheit außerhalb des Bereichs wird abgelehnt; Lebensbereich mit Bewertungen ist geschützt', async () => {
    const { inst, user, T, create, areas } = await setup();
    await create('bewertungen', { datum: '2026-11-01', lebensbereich: areas[0]!.id, zufriedenheit_0_100: 55 });
    await create('bewertungen', { datum: '2026-12-01', lebensbereich: areas[0]!.id, zufriedenheit_0_100: 70 });
    await expect(create('bewertungen', { datum: '2026-12-02', lebensbereich: areas[1]!.id, zufriedenheit_0_100: 120 })).rejects.toThrow(/record.invalid/);
    const del = await user.execute({ type: 'record.delete', appId: inst.appId, tableId: T('lebensbereiche').id, recordId: areas[0]!.id });
    expect(!del.ok && del.error.code).toBe('record.referenced');
  });

  it('Vision und Ziel beziehen sich auf mehrere Lebensbereiche (n:m); Zielfortschritt getrennt von der Zufriedenheit', async () => {
    const { inst, user, T, F, opt, create, areas } = await setup();
    const vision = await create('visionen', { titel: 'Fit mit 50', horizont: opt('visionen', 'horizont', 'Fünfjahresvision'), konkrete_aussagen: '- Ich laufe dreimal pro Woche.', lebensbereiche: [areas[0]!.id, areas[2]!.id] });
    const ziel = await create('ziele', { titel: 'Halbmarathon 2027', vision: vision.id, lebensbereiche: [areas[0]!.id, areas[11]!.id], jahres_prioritaet: true, status: opt('ziele', 'status', 'Aktiv'), fortschritt: 20 });
    expect(ziel.values[F('ziele', 'lebensbereiche')]).toEqual([areas[0]!.id, areas[11]!.id].sort());
    const prios = await user.query(inst.appId, { tableId: T('ziele').id, where: { op: 'has_any', field: F('ziele', 'lebensbereiche'), value: [areas[11]!.id] } });
    expect(prios.records.map((r) => r.id)).toEqual([ziel.id]);
  });

  it('Fokus: mehr als drei unterstützende Gewohnheiten je Jahres-Priorität werden markiert (nur Warnung)', async () => {
    const { user, inst, T, F, opt, create } = await setup();
    const ziel = await create('ziele', { titel: 'Gesünder leben', jahres_prioritaet: true, status: opt('ziele', 'status', 'Aktiv') });
    for (const n of ['Laufen', 'Dehnen', 'Wasser trinken']) await create('gewohnheiten', { name: n, art: opt('gewohnheiten', 'art', 'Unterstützend (Priorität)'), ziel: ziel.id });
    expect((await user.getRecord(inst.appId, T('ziele').id, ziel.id))!.values[F('ziele', 'fokus_mehr_als_3_gewohnheiten')]).toBe(false);
    await create('gewohnheiten', { name: 'Früh schlafen', art: opt('gewohnheiten', 'art', 'Unterstützend (Priorität)'), ziel: ziel.id });
    const after = (await user.getRecord(inst.appId, T('ziele').id, ziel.id))!;
    expect([after.values[F('ziele', 'unterstuetzende_gewohnheiten')], after.values[F('ziele', 'fokus_mehr_als_3_gewohnheiten')]]).toEqual([4, true]);
  });

  it('Aufgabe erledigen setzt „Erledigt am“ und nimmt sie aus „Heute“ (Automation); wieder öffnen leert das Datum', async () => {
    const { inst, user, T, F, create } = await setup();
    const a = await create('aufgaben', { titel: 'Laufschuhe kaufen', heute_wichtig: true });
    const done = await user.execute({ type: 'record.update', appId: inst.appId, tableId: T('aufgaben').id, recordId: a.id, patch: { [F('aufgaben', 'erledigt')]: true } as never, expectedVersion: a.version });
    if (!done.ok) throw new Error(done.error.message);
    await user.automationsIdle();
    const r = (await user.getRecord(inst.appId, T('aufgaben').id, a.id))!;
    const d = new Date();
    const heute = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect([r.values[F('aufgaben', 'erledigt_am')], r.values[F('aufgaben', 'heute_wichtig')]]).toEqual([heute, false]);
    const reopen = await user.execute({ type: 'record.update', appId: inst.appId, tableId: T('aufgaben').id, recordId: a.id, patch: { [F('aufgaben', 'erledigt')]: false } as never, expectedVersion: r.version });
    if (!reopen.ok) throw new Error(reopen.error.message);
    await user.automationsIdle();
    expect((await user.getRecord(inst.appId, T('aufgaben').id, a.id))!.values[F('aufgaben', 'erledigt_am')] ?? null).toBeNull();
  });

  it('Cockpit: letzte Bewertung je Bereich, Säulen- und Gesamtmittel, Fokus, Heute und Review-Rhythmus aus den Daten', async () => {
    const { inst, user, opt, create, areas } = await setup();
    await create('bewertungen', { datum: '2026-10-01', lebensbereich: areas[0]!.id, zufriedenheit_0_100: 20 });
    await create('bewertungen', { datum: '2026-12-01', lebensbereich: areas[0]!.id, zufriedenheit_0_100: 70 });
    await create('bewertungen', { datum: '2026-12-01', lebensbereich: areas[1]!.id, zufriedenheit_0_100: 50 });
    const ziel = await create('ziele', { titel: 'Halbmarathon', jahres_prioritaet: true, status: opt('ziele', 'status', 'Aktiv') });
    const gw = await create('gewohnheiten', { name: 'Laufen', art: opt('gewohnheiten', 'art', 'Unterstützend (Priorität)'), ziel: ziel.id });
    await create('abhakliste', { datum: '2026-12-01', gewohnheit: gw.id });
    await create('aufgaben', { titel: 'Schuhe kaufen', heute_wichtig: true });
    await create('reviews', { titel: 'KW 49', rhythmus: opt('reviews', 'rhythmus', 'Wöchentlich'), datum: '2026-12-01' });
    const o = unwrap(await user.lifeOs(inst.appId));
    expect(o.pillars.map((p) => p.label)).toEqual(['Gesundheit', 'Arbeit', 'Spiel', 'Liebe']);
    expect(o.pillars[0]!.areas.map((a) => a.score)).toEqual([70, 50, null]);
    expect(o.pillars[0]!.mean).toEqual({ tenths: 600, rated: 2, total: 3 });
    expect(o.overall).toEqual({ tenths: 600, rated: 2, total: 12 });
    expect(o.priorities.map((p) => [p.title, p.habits])).toEqual([['Halbmarathon', 1]]);
    expect(o.today.tasks.map((t) => t.title)).toEqual(['Schuhe kaufen']);
    expect(o.today.habits.map((h) => h.name)).toEqual(['Laufen']);
    expect(o.reviews.find((r) => r.cadence === 'woche')!.last).toBe('2026-12-01');
  });

  it('Scorecard: Ø-Zufriedenheit je Lebensbereich aus den Bewertungen der letzten 30 Tage', async () => {
    const { inst, user, def, create, areas } = await setup();
    const today = new Date();
    const iso = (d: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - d, 12).toISOString().slice(0, 10);
    await create('bewertungen', { datum: iso(2), lebensbereich: areas[0]!.id, zufriedenheit_0_100: 60 });
    await create('bewertungen', { datum: iso(5), lebensbereich: areas[0]!.id, zufriedenheit_0_100: 80 });
    await create('bewertungen', { datum: iso(60), lebensbereich: areas[0]!.id, zufriedenheit_0_100: 10 });
    const dash = unwrap(await user.dashboardData(inst.appId, def.dashboards![0]!.id));
    const wid = def.dashboards![0]!.widgets.find((x) => x.title.startsWith('Zufriedenheit je Lebensbereich'))!.id;
    const w = dash.widgets.find((x) => x.widgetId === wid)!;
    if (!w.ok) throw new Error(w.error.message);
    // Ø 60 und 80 = 70; die Bewertung von vor 60 Tagen zählt nicht
    expect(w.data.groups?.map((g) => [g.label, String(g.value)])).toEqual([['Körperliche Gesundheit', String(w.data.value)]]);
    expect(w.data.count).toBe(2);
    expect(w.data.value).toBe(7000n); // 70,00 (Dezimalzahl mit 2 Stellen, exakt)
  });
});
