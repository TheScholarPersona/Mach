import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { FieldDef } from '@forge/definition';
import { ForgeService, inlineEditProblem, nextCell } from '../src/index.ts';

const field = (type: string, extra: Partial<FieldDef> = {}): FieldDef => ({ id: `fld_${type}`, key: type, label: type, type, ...extra }) as FieldDef;

describe('Direktbearbeitung: Regeln (ADR-0086)', () => {
  it('einzeilige Feldarten ja; Langtext, Mehrfachauswahl, Verknüpfung, Datei, Berechnetes und Archiviertes nein', () => {
    for (const t of ['text', 'integer', 'decimal', 'currency', 'percent', 'date', 'time', 'datetime', 'boolean', 'single_select', 'email', 'phone', 'url']) expect(inlineEditProblem(field(t))).toBeNull();
    for (const t of ['long_text', 'multi_select', 'reference', 'file', 'image', 'address', 'geo', 'formula', 'created_at', 'autonumber']) expect(inlineEditProblem(field(t))).not.toBeNull();
    expect(inlineEditProblem(field('text', { archived: true }))).toBe('Feld nicht gefunden');
    expect(inlineEditProblem(undefined)).toBe('Feld nicht gefunden');
  });

  it('Tab und Umschalt+Tab springen über nicht bearbeitbare Spalten und am Zeilenende in die nächste Zeile', () => {
    expect(nextCell(3, [0, 2, 3], 0, 0, 1)).toEqual({ row: 0, col: 2 });
    expect(nextCell(3, [0, 2, 3], 0, 3, 1)).toEqual({ row: 1, col: 0 });
    expect(nextCell(3, [0, 2, 3], 2, 3, 1)).toBeNull();
    expect(nextCell(3, [0, 2, 3], 1, 0, -1)).toEqual({ row: 0, col: 3 });
    expect(nextCell(3, [0, 2, 3], 0, 0, -1)).toBeNull();
    expect(nextCell(3, [0, 2, 3], 0, 1, 1)).toEqual({ row: 0, col: 2 });
    expect(nextCell(3, [], 0, 0, 1)).toBeNull();
  });
});

describe('Direktbearbeitung im Dienst (ADR-0086)', () => {
  it('Zelle ändern mit Rückgängig; nicht bearbeitbares Feld → cell.not_editable; veraltete Version → record.version_conflict', async () => {
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const user = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/aufgaben.forgetemplate.json', import.meta.url), 'utf8'));
    const { appId } = unwrap(await user.installTemplate(tpl, { withData: false }));
    const t = (await user.getDefinition(appId)).tables[0]!;
    const id = (k: string) => t.fields.find((f) => f.key === k)!.id;
    const status = t.fields.find((f) => f.key === 'status')!.options!.choices!;
    const c = await user.execute({ type: 'record.create', appId, tableId: t.id, values: { [id('titel')]: 'Alt', [id('status')]: status[0]!.id } });
    if (!c.ok) throw Error(c.error.message);
    const rec = c.record!;

    const r = await user.updateCell(appId, t.id, rec.id, id('titel'), 'Neu', rec.version);
    expect(r.ok).toBe(true);
    expect((await user.getRecord(appId, t.id, rec.id))?.values[id('titel')]).toBe('Neu');
    if (r.ok) unwrap(await user.undo(r.txId));
    expect((await user.getRecord(appId, t.id, rec.id))?.values[id('titel')]).toBe('Alt');

    const notes = await user.updateCell(appId, t.id, rec.id, id('notiz'), 'x', rec.version);
    expect(!notes.ok && notes.error.code).toBe('cell.not_editable');
    const stale = await user.updateCell(appId, t.id, rec.id, id('titel'), 'Später', rec.version);
    expect(!stale.ok && stale.error.code).toBe('record.version_conflict');
    const invalid = await user.updateCell(appId, t.id, rec.id, id('titel'), null, (await user.getRecord(appId, t.id, rec.id))!.version);
    expect(invalid.ok).toBe(false);
  });
});
