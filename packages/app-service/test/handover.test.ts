import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';
import { fillPlaceholders } from '../src/handover.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const VIEL = 'viw_5y7u9i1o3p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', halter: 'fld_2a4s6d8f0g', bestand: 'fld_8u0i2o4p6a', km: 'fld_0q4w6e8r1t', name: 'fld_7c9v1b3n5m' };
const example = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(example()));
  const add = async (tableId: string, values: Record<string, unknown>) => expect((await designer.execute({ type: 'record.create', appId: APP, tableId, values: values as never })).ok).toBe(true);
  await add(HA, { [F.name]: 'Erika Muster' });
  const halter = (await designer.query(APP, { tableId: HA })).records[0]!.id;
  await add(FZ, { [F.kz]: 'B-AI 1', [F.hersteller]: 'VW', [F.preis]: 1_234_550n, [F.halter]: halter, [F.bestand]: true, [F.km]: 150_000 });
  await add(FZ, { [F.kz]: 'B-AI 2', [F.hersteller]: 'Kia', [F.bestand]: true, [F.km]: 120_000 });
  await add(FZ, { [F.kz]: 'B-AI 3', [F.hersteller]: 'Fiat', [F.bestand]: false, [F.km]: 10 });
  return { svc, designer };
}

describe('AI Handover (ADR-0062)', () => {
  it('Platzhalter: bekannte ersetzt, unbekannte bleiben stehen', () => {
    expect(fillPlaceholders('{{app}} / {{ Tabelle }} / {{x}}', { app: 'A', tabelle: 'T' })).toBe('A / T / {{x}}');
  });

  it('Tabelle mit Ansicht: Auftrag, Kontext, Datenmodell, Daten gefiltert und begrenzt, Felder ausgeschlossen, Antwortformat', async () => {
    const { designer } = await setup();
    const r = await designer.handover(APP, { name: 'Vielfahrer prüfen', tables: [{ tableId: FZ, viewId: VIEL }], task: 'Prüfe {{anzahl}} Fahrzeuge aus {{tabelle}} in „{{app}}“.', answerFormat: 'Eine Tabelle mit Kennzeichen und Empfehlung.', limit: 1, excludeFieldIds: [F.preis] });
    const md = r.markdown;
    expect(md.startsWith('# AI Handover: Vielfahrer prüfen\n')).toBe(true);
    expect(md).toContain('## Auftrag\n\nPrüfe 1 Fahrzeuge aus „Fahrzeuge“ in „Fahrzeugverwaltung“.');
    expect(md).toContain('- **Tabelle Fahrzeuge:** 1 von 2 Einträgen, Ansicht „Im Bestand, Vielfahrer“');
    expect(md).toContain('| Kraftstoff | Einfachauswahl |');
    expect(md).toContain('verweist auf „Halter“');
    expect(md).not.toContain('Kaufpreis |');
    expect(md).toContain('_Gekürzt: 1 von 2 Einträgen._');
    expect(md).not.toContain('B-AI 3');
    expect(md).toContain('## Antwortformat\n\nEine Tabelle mit Kennzeichen und Empfehlung.');
    expect(r.counts).toEqual([{ tableId: FZ, name: 'Fahrzeuge', included: 1, total: 2 }]);
    expect(r.tokens).toBe(Math.ceil(md.length / 4));
    expect(r.fileName).toMatch(/^handover-vielfahrer-pruefen-\d{4}-\d{2}-\d{2}\.md$/);
  });

  it('ganze App, Abschnitte abschaltbar, Verknüpfungen mit Namen', async () => {
    const { designer } = await setup();
    const all = await designer.handover(APP, { name: 'App', layout: 'sections' });
    expect(all.counts.map((c) => c.total)).toEqual([3, 1]);
    expect(all.markdown).toContain('- **Halter:** Erika Muster');
    const lean = await designer.handover(APP, { name: 'Nur Modell', sections: { data: false, context: false } });
    expect(lean.markdown).toContain('## Datenmodell');
    expect(lean.markdown).not.toContain('## Daten\n');
    expect(lean.markdown).not.toContain('## Kontext');
  });

  it('[regel] Vorlagen speichern veröffentlicht nur die Vorlagen; offener Entwurf übernimmt sie, Nutzer ohne Designerrolle dürfen nicht speichern', async () => {
    const { svc, designer } = await setup();
    const draft = example();
    const base = draft.app.revision;
    draft.app.revision = base + 1;
    draft.app.description = 'Entwurf';
    unwrap(await designer.saveDraft(APP, draft));
    const h = [{ id: 'hnd_vorlage0001', name: 'Flotte', tables: [{ tableId: FZ }] }];
    const r = unwrap(await designer.saveHandovers(APP, h));
    expect(r.revision).toBe(base + 1);
    expect((await designer.getDefinition(APP)).handovers).toEqual(h);
    const d = await designer.getDefinition(APP, 'draft');
    expect(d.handovers).toEqual(h);
    expect(d.app.revision).toBe(base + 2);
    expect(d.app.description).toBe('Entwurf');
    expect(unwrap(await designer.saveHandovers(APP, h)).revision).toBe(base + 1);
    const bad = await designer.saveHandovers(APP, [{ id: 'hnd_vorlage0002', name: 'X', tables: [{ tableId: 'tbl_gibtsnicht00' }] }]);
    expect(!bad.ok && bad.error.code).toBe('migration.invalid_draft');
    const reader = svc.session({ actor: 'user:leser', role: 'user', origin: 'ui' });
    expect((await reader.saveHandovers(APP, [])).ok).toBe(false);
    expect((await reader.handover(APP, { name: 'Lesen' })).counts.length).toBe(2);
  });
});
