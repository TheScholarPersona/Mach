import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { FieldDef, TableDef } from '@forge/definition';
import {
  ForgeService, rankCommands, cardOrder, dayOf, doneValue, dueBucket, dueSourceProblem, dueUpperBound, isDone, readNexusSettings, shiftDay, suggestDueSource, toggleFavoriteIn,
} from '../src/index.ts';

const field = (f: Partial<FieldDef> & Pick<FieldDef, 'id' | 'type'>): FieldDef => ({ key: f.id, label: f.id, ...f }) as FieldDef;

describe('Nexus persönlich: Fällig-Logik (ADR-0085)', () => {
  it('Tagesgrenzen: überfällig, heute, bald bis einschließlich heute + n; Monats- und Jahreswechsel', () => {
    expect(dueBucket('2026-12-13', '2026-12-14', 7)).toBe('overdue');
    expect(dueBucket('2026-12-14', '2026-12-14', 7)).toBe('today');
    expect(dueBucket('2026-12-21', '2026-12-14', 7)).toBe('soon');
    expect(dueBucket('2026-12-22', '2026-12-14', 7)).toBeNull();
    expect(dueBucket(null, '2026-12-14', 7)).toBeNull();
    expect(shiftDay('2026-12-28', 7)).toBe('2027-01-04');
    expect(shiftDay('2028-02-28', 1)).toBe('2028-02-29');
    expect(shiftDay('2026-03-28', 2)).toBe('2026-03-30'); // Sommerzeitwechsel ohne Verschiebung
    expect(dueUpperBound('2026-12-14', 7, 'date')).toBe('2026-12-22');
  });

  it('Zeitzone: Zeitpunkte zählen nach dem lokalen Kalendertag des Geräts', () => {
    const lateEvening = new Date(2026, 11, 14, 23, 30).toISOString();
    const earlyMorning = new Date(2026, 11, 15, 0, 15).toISOString();
    expect(dayOf(lateEvening, 'datetime')).toBe('2026-12-14');
    expect(dayOf(earlyMorning, 'datetime')).toBe('2026-12-15');
    expect(dayOf('2026-12-14', 'date')).toBe('2026-12-14');
    expect(dayOf('kaputt', 'date')).toBeNull();
    // Grenze für Zeitpunkte = lokale Mitternacht nach dem Fenster
    expect(dueUpperBound('2026-12-14', 0, 'datetime')).toBe(new Date(2026, 11, 15).toISOString());
    expect(earlyMorning >= dueUpperBound('2026-12-14', 0, 'datetime')).toBe(true);
    expect(lateEvening < dueUpperBound('2026-12-14', 0, 'datetime')).toBe(true);
  });

  it('Erledigt erkennen: Ja/Nein = Ja; Auswahl nach Bezeichnung („Erledigt“, „Fertig“, „Done“), sonst nicht abhakbar', () => {
    const bool = field({ id: 'fld_b', type: 'boolean' });
    const status = field({ id: 'fld_s', type: 'single_select', options: { choices: [{ id: 'c1', label: 'Offen' }, { id: 'c2', label: 'In Arbeit' }, { id: 'c3', label: ' Erledigt ' }, { id: 'c4', label: 'Done' }] } });
    const prio = field({ id: 'fld_p', type: 'single_select', options: { choices: [{ id: 'h', label: 'Hoch' }] } });
    expect(doneValue(bool)).toBe(true);
    expect(doneValue(status)).toBe('c3');
    expect(doneValue(prio)).toBeNull();
    expect(doneValue(field({ id: 'fld_t', type: 'text' }))).toBeNull();
    expect(isDone(status, 'c4')).toBe(true);
    expect(isDone(status, 'c2')).toBe(false);
    expect(isDone(bool, false)).toBe(false);
    expect(isDone(undefined, true)).toBe(false);
  });

  it('Vorschlag und Prüfung einer Quelle; Regel nexus.due_field', () => {
    const t: TableDef = {
      id: 'tbl_a', key: 'a', name: 'Aufgaben', primaryFieldId: 'fld_t',
      fields: [
        field({ id: 'fld_t', type: 'text' }),
        field({ id: 'fld_e', type: 'date', label: 'Erstellt' }),
        field({ id: 'fld_f', type: 'date', label: 'Fällig am' }),
        field({ id: 'fld_x', type: 'boolean', label: 'Erledigt' }),
      ],
    } as TableDef;
    expect(suggestDueSource('app_x', t)).toEqual({ appId: 'app_x', tableId: 'tbl_a', dateFieldId: 'fld_f', doneFieldId: 'fld_x' });
    expect(dueSourceProblem({ appId: 'app_x', tableId: 'tbl_a', dateFieldId: 'fld_f' }, t)).toBeNull();
    expect(dueSourceProblem({ appId: 'app_x', tableId: 'tbl_a', dateFieldId: 'fld_t' }, t)?.code).toBe('nexus.due_field');
    expect(dueSourceProblem({ appId: 'app_x', tableId: 'tbl_a', dateFieldId: 'fld_f', doneFieldId: 'fld_t' }, t)?.code).toBe('nexus.done_field');
    expect(dueSourceProblem({ appId: 'app_x', tableId: 'tbl_a', dateFieldId: 'fld_f' }, undefined)?.code).toBe('nexus.due_table');
    expect(suggestDueSource('app_x', { ...t, fields: [field({ id: 'fld_t', type: 'text' })] })).toBeNull();
  });

  it('Einstellungen tolerant lesen; Favoriten umschalten; Kartenreihenfolge vollständig', () => {
    const s = readNexusSettings({ favorites: [{ kind: 'table', appId: 'a', tableId: 't' }, { kind: 'table', appId: 'a', tableId: 't' }, { kind: 'record', appId: 'a' }, 'x'], cards: { order: ['apps', 'bogus', 'due'], hidden: ['recent'] } });
    expect(s.favorites).toEqual([{ kind: 'table', appId: 'a', tableId: 't' }]);
    expect(s.cards.order).toEqual(['apps', 'due', 'favorites', 'notices', 'health', 'recent']);
    expect(s.cards.hidden).toEqual(['recent']);
    expect(cardOrder(undefined)[0]).toBe('favorites');
    const on = toggleFavoriteIn(s.favorites, { kind: 'dashboard', appId: 'a', dashboardId: 'd' });
    expect(on.favorite).toBe(true);
    expect(on.list[0]).toEqual({ kind: 'dashboard', appId: 'a', dashboardId: 'd' });
    expect(toggleFavoriteIn(on.list, { kind: 'dashboard', appId: 'a', dashboardId: 'd' })).toEqual({ list: s.favorites, favorite: false });
  });
});

describe('Favoriten im Befehlsmenü (ADR-0085)', () => {
  it('ohne Eingabe ganz vorn, vor zuletzt Benutztem; mit Eingabe Vorsprung bei gleicher Passung', () => {
    const items = [
      { id: 'table:a:t', label: 'Aufgaben', group: 'table' as const },
      { id: 'place:health', label: 'Systemzustand', group: 'place' as const },
      { id: 'fav:record:a:t:r', label: 'Aufgaben Steuer', group: 'favorite' as const },
    ];
    expect(rankCommands(items, '', ['place:health']).map((i) => i.id)).toEqual(['fav:record:a:t:r', 'place:health', 'table:a:t']);
    expect(rankCommands(items, 'aufg')[0]!.id).toBe('fav:record:a:t:r');
  });
});

describe('Nexus persönlich im Dienst (ADR-0085)', () => {
  async function setup() {
    const now = new Date(2026, 11, 14, 12, 0).getTime();
    const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now } }));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const user = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/aufgaben.forgetemplate.json', import.meta.url), 'utf8'));
    const { appId } = unwrap(await user.installTemplate(tpl, { withData: false }));
    const t = (await user.getDefinition(appId)).tables[0]!;
    const id = (k: string) => t.fields.find((f) => f.key === k)!.id;
    const choice = (label: string) => t.fields.find((f) => f.key === 'status')!.options!.choices!.find((c) => c.label === label)!.id;
    const add = async (titel: string, faellig: string | null, status = 'Offen') => {
      const r = await user.execute({ type: 'record.create', appId, tableId: t.id, values: { [id('titel')]: titel, [id('status')]: choice(status), [id('faellig')]: faellig } });
      if (!r.ok) throw Error(r.error.message);
      return r.record!.id;
    };
    return { user, appId, t, id, add };
  }

  it('Quelle wählen, Fälliges über die Tage verteilt, Erledigtes und Fernes fehlt; Abhaken mit Rückgängig', async () => {
    const { user, appId, t, id, add } = await setup();
    const cands = await user.dueCandidates();
    expect(cands[0]!.tables[0]!.suggestion).toEqual({ appId, tableId: t.id, dateFieldId: id('faellig'), doneFieldId: id('status') });
    expect((await user.dueItems()).items).toEqual([]);

    await add('Alt', '2026-12-01');
    const heute = await add('Heute', '2026-12-14');
    await add('Bald', '2026-12-21');
    await add('Zu weit', '2026-12-22');
    await add('Schon erledigt', '2026-12-10', 'Erledigt');
    await add('Ohne Datum', null);

    unwrap(await user.updateNexusSettings({ due: [cands[0]!.tables[0]!.suggestion] }));
    const due = await user.dueItems(7);
    expect(due.today).toBe('2026-12-14');
    expect(due.items.map((i) => [i.label, i.bucket])).toEqual([['Alt', 'overdue'], ['Heute', 'today'], ['Bald', 'soon']]);
    expect(due.items.every((i) => i.canComplete && i.appName === 'Aufgaben')).toBe(true);

    const done = unwrap(await user.completeDue(appId, t.id, heute));
    expect((await user.dueItems()).items.map((i) => i.label)).toEqual(['Alt', 'Bald']);
    unwrap(await user.undo(done.txId));
    expect((await user.dueItems()).items.map((i) => i.label)).toEqual(['Alt', 'Heute', 'Bald']);
    expect((await user.dueItems(0)).items.map((i) => i.label)).toEqual(['Alt', 'Heute']);

    const bad = await user.updateNexusSettings({ due: [{ appId, tableId: t.id, dateFieldId: id('titel') }] });
    expect(!bad.ok && bad.error.code).toBe('nexus.due_field');
    unwrap(await user.updateNexusSettings({ due: [{ appId, tableId: t.id, dateFieldId: id('faellig') }] }));
    const noDone = await user.completeDue(appId, t.id, heute);
    expect(!noDone.ok && noDone.error.code).toBe('nexus.no_done_field');
  });

  it('Favoriten: umschalten, mit Bezeichnung lesen; gelöschte Einträge verschwinden aus der Anzeige', async () => {
    const { user, appId, t, add } = await setup();
    const rec = await add('Steuer machen', null);
    expect(unwrap(await user.toggleFavorite({ kind: 'record', appId, tableId: t.id, recordId: rec })).favorite).toBe(true);
    unwrap(await user.toggleFavorite({ kind: 'table', appId, tableId: t.id }));
    const favs = await user.favorites();
    expect(favs.map((f) => [f.kind, f.label, f.detail])).toEqual([['table', 'Aufgaben', 'Aufgaben'], ['record', 'Steuer machen', 'Aufgaben · Aufgaben']]);
    const bad = await user.toggleFavorite({ kind: 'record', appId } as never);
    expect(!bad.ok && bad.error.code).toBe('nexus.favorite');
    expect((await user.execute({ type: 'record.delete', appId, tableId: t.id, recordId: rec })).ok).toBe(true);
    expect((await user.favorites()).map((f) => f.kind)).toEqual(['table']);
    expect((await user.nexusSettings()).favorites).toHaveLength(2);
    unwrap(await user.updateNexusSettings({ cards: { order: ['due'], hidden: ['apps'] } }));
    expect((await user.nexusSettings()).cards.hidden).toEqual(['apps']);
  });
});
