import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateDefinition, type AppDefinition } from '@forge/definition';
import { unwrap } from '@forge/foundation';
import { addHandover, removeHandover, removeView, updateHandover } from '../src/index.ts';

const def = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const VIEL = 'viw_5y7u9i1o3p';
const PREIS = 'fld_7p1x5m8q2c';

describe('AI-Handover-Vorlagen im Studio (ADR-0062)', () => {
  it('anlegen, ändern, entfernen – Standardwerte werden nicht gespeichert, Definition bleibt gültig', () => {
    const d0 = def();
    const { def: d1, handoverId } = unwrap(addHandover(d0, { name: '  Flotte  prüfen ', tables: [{ tableId: FZ, viewId: VIEL }], sections: { context: true, rules: false }, limit: 200, layout: 'table', excludeFieldIds: [PREIS, PREIS], task: ' Prüfe {{tabelle}} ' }));
    expect(d0.handovers).toBeUndefined();
    expect(handoverId).toMatch(/^hnd_[0-9a-z]{14}$/);
    expect(d1.handovers).toEqual([{ id: handoverId, name: 'Flotte prüfen', tables: [{ tableId: FZ, viewId: VIEL }], task: 'Prüfe {{tabelle}}', sections: { rules: false }, excludeFieldIds: [PREIS] }]);
    expect(validateDefinition(d1).issues.filter((i) => i.severity === 'error')).toEqual([]);
    const d2 = unwrap(updateHandover(d1, handoverId, { name: 'Ganze App', limit: 50, layout: 'sections' }));
    expect(d2.handovers![0]).toEqual({ id: handoverId, name: 'Ganze App', limit: 50, layout: 'sections' });
    expect(unwrap(removeHandover(d2, handoverId)).handovers).toBeUndefined();
  });

  it('lehnt Ungültiges mit verständlicher Meldung ab', () => {
    const { def: d1 } = unwrap(addHandover(def(), { name: 'Flotte' }));
    const taken = addHandover(d1, { name: 'flotte' });
    expect(!taken.ok && taken.error.code).toBe('studio.handover_name_taken');
    const wrongView = addHandover(def(), { name: 'X', tables: [{ tableId: HA, viewId: VIEL }] });
    expect(!wrongView.ok && wrongView.error.message).toMatch(/gehört nicht zur Tabelle „Halter“/);
    const twice = addHandover(def(), { name: 'X', tables: [{ tableId: FZ }, { tableId: FZ }] });
    expect(!twice.ok && twice.error.message).toMatch(/doppelt/);
    expect(addHandover(def(), { name: 'X', limit: 5000 }).ok).toBe(false);
    expect(addHandover(def(), { name: ' ' }).ok).toBe(false);
    expect(updateHandover(def(), 'hnd_gibtsnicht00', { name: 'X' }).ok).toBe(false);
  });

  it('Entfernen einer Ansicht streicht sie aus Vorlagen; die Tabelle bleibt gewählt', () => {
    const { def: d1 } = unwrap(addHandover(def(), { name: 'Vielfahrer', tables: [{ tableId: FZ, viewId: VIEL }] }));
    const d2 = unwrap(removeView(d1, VIEL));
    expect(d2.handovers![0]!.tables).toEqual([{ tableId: FZ }]);
    expect(validateDefinition(d2).issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('[regel] Validierung meldet fehlende Tabellen und fremde Ansichten in Vorlagen', () => {
    const d = def();
    d.handovers = [{ id: 'hnd_aaaaaaaaaa', name: 'A', tables: [{ tableId: 'tbl_gibtsnicht00' }, { tableId: HA, viewId: VIEL }] }];
    const codes = validateDefinition(d).issues.map((i) => i.code);
    expect(codes).toContain('handover.table_missing');
    expect(codes).toContain('handover.view_table');
  });
});
