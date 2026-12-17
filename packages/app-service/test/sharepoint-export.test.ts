import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { unzip } from '@forge/vault';
import { ForgeService, SHAREPOINT_SCRIPT, spFileName, type SpSchema } from '../src/index.ts';

const tpl = (name: string) => JSON.parse(readFileSync(new URL(`../../../schema/templates/${name}.forgetemplate.json`, import.meta.url), 'utf8'));
const text = (b: Uint8Array | undefined) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs: new MemoryBlobStore(), openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const create = async (appId: string, tableId: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId, tableId, values: values as never });
    if (!r.ok) throw new Error(`${r.error.message} ${JSON.stringify(r.fieldIssues ?? '')}`);
    return r.record!;
  };
  return { designer, user, create };
}

describe('SharePoint-Paket (ADR-0095)', () => {
  it('Listen und Spalten: Namen aus IDs, Währung mit exakter Textspalte, Verknüpfung als Lookup, Rückseite und Formeln als Unterschied', async () => {
    const { designer, user } = await setup();
    const appId = unwrap(await designer.installTemplate(tpl('leadership'))).appId;
    const def = (await designer.getDefinition(appId))!;
    const projekte = def.tables.find((t) => t.name === 'Projekte')!;
    const portfolios = def.tables.find((t) => t.name === 'Portfolios')!;
    const plan: SpSchema = await user.sharePointPlan(appId);
    expect(plan.format).toBe('cuong.sharepoint');
    const list = plan.lists.find((l) => l.tableId === projekte.id)!;
    expect(list.url).toBe(`Lists/T_${projekte.id.slice(4)}`);
    expect(list.titleField.displayName).toBe('Projektname');
    const budget = projekte.fields.find((f) => f.label === 'Budget')!;
    expect(list.fields.filter((f) => f.source === budget.id).map((f) => [f.internalName, f.type])).toEqual([[`F_${budget.id.slice(4)}`, 'Currency'], [`F_${budget.id.slice(4)}_x`, 'Text']]);
    const portfolio = projekte.fields.find((f) => f.label === 'Portfolio')!;
    expect(list.fields.find((f) => f.source === portfolio.id)).toMatchObject({ type: 'Lookup', lookupList: `Lists/T_${portfolios.id.slice(4)}` });
    expect(list.fields.find((f) => f.displayName === 'Phase')).toMatchObject({ type: 'Choice' });
    expect(list.fields.find((f) => f.displayName === 'Phase')!.choices!.length).toBeGreaterThan(1);
    expect(list.fields.find((f) => f.displayName === 'Budgetabweichung')).toMatchObject({ type: 'Note', fixed: true });
    // Rückseite (Portfolios › Projekte) entfällt, mit Begründung
    expect(plan.lists.find((l) => l.tableId === portfolios.id)!.fields.some((f) => f.displayName === 'Projekte')).toBe(false);
    expect(plan.losses).toContainEqual(expect.objectContaining({ table: 'Portfolios', field: 'Projekte' }));
    expect(plan.losses).toContainEqual(expect.objectContaining({ table: 'Projekte', field: 'Budget' }));
    // keine physischen Namen aus Bezeichnungen
    for (const l of plan.lists) for (const f of l.fields) expect(f.internalName).toMatch(/^F_[0-9a-z]+(_x)?$/i);
  });

  it('Paket: CSV mit BOM und festen Werten (Betrag exakt, Datum ISO, Auswahl als Bezeichnung, Lookup als ForgeId); Skript ohne Daten', async () => {
    const { designer, user, create } = await setup();
    const appId = unwrap(await designer.installTemplate(tpl('leadership'), { name: 'Portfolio "Nord", 2027', withData: false })).appId;
    const def = (await designer.getDefinition(appId))!;
    const projekte = def.tables.find((t) => t.name === 'Projekte')!;
    const portfolios = def.tables.find((t) => t.name === 'Portfolios')!;
    const f = (label: string) => projekte.fields.find((x) => x.label === label)!;
    const phase = f('Phase').options!.choices![1]!;
    const pf = await create(appId, portfolios.id, { [portfolios.primaryFieldId]: 'Digital' });
    const p = await create(appId, projekte.id, { [projekte.primaryFieldId]: 'Neues "CRM", Phase 2', [f('Portfolio').id]: pf.id, [f('Phase').id]: phase.id, [f('Start').id]: '2027-03-01', [f('Budget').id]: 123456789n, [f('Ziele').id]: '=SUMME(A1)\nZeile 2' });
    const out = await user.exportSharePoint(appId);
    expect(out).toMatchObject({ lists: def.tables.length, records: 2, files: 0, missingFiles: 0 });
    expect(out.fileName).toMatch(/-sharepoint-\d{4}-\d{2}-\d{2}\.zip$/);
    const files = unzip(out.bytes, 10_000_000);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['schema.json', 'README.md', 'Import-CuongOs.ps1', `data/T_${projekte.id.slice(4)}.csv`]));
    const schema = JSON.parse(text(files['schema.json'])) as SpSchema;
    expect(schema.app.name).toBe('Portfolio "Nord", 2027');
    const csv = text(files[`data/T_${projekte.id.slice(4)}.csv`]);
    expect(csv.startsWith('\ufeffForgeId,Title,')).toBe(true);
    const header = csv.slice(1).split('\r\n')[0]!.split(',');
    // ein einfacher RFC-4180-Leser für die Prüfung
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let q = false;
    const body = csv.slice(1 + csv.slice(1).indexOf('\r\n') + 2);
    for (let i = 0; i < body.length; i++) {
      const c = body[i]!;
      if (q) {
        if (c === '"' && body[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\r' && body[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
      else cell += c;
    }
    expect(rows).toHaveLength(1);
    const get = (name: string) => rows[0]![header.indexOf(name)];
    const col = (label: string) => `F_${f(label).id.slice(4)}`;
    expect(get('ForgeId')).toBe(p.id);
    expect(get('Title')).toBe('Neues "CRM", Phase 2');
    expect(get(col('Budget'))).toBe('1234567.89');
    expect(get(`${col('Budget')}_x`)).toBe('1234567.89 EUR');
    expect(get(col('Start'))).toBe('2027-03-01');
    expect(get(col('Phase'))).toBe(phase.label);
    expect(get(col('Portfolio'))).toBe(pf.id);
    expect(get(col('Ziele'))).toBe('=SUMME(A1)\nZeile 2'); // keine Formel-Maskierung, Zeilenumbruch bleibt
    // Das Skript ist fest: keine Namen oder Werte aus der App
    const ps = text(files['Import-CuongOs.ps1']);
    expect(ps).toBe('\ufeff' + SHAREPOINT_SCRIPT.replace(/\r?\n/g, '\r\n'));
    for (const s of ['Nord', 'Digital', 'CRM', projekte.id, p.id]) expect(ps).not.toContain(s);
    expect(text(files['README.md'])).toContain('Register-PnPEntraIDAppForInteractiveLogin');
  });

  it('Dateien als Anlagen unter files/; Spalte _Files; sichere Dateinamen', async () => {
    const { designer, user, create } = await setup();
    const appId = unwrap(await designer.installTemplate(tpl('dokumententresor'), { withData: false })).appId;
    const def = (await designer.getDefinition(appId))!;
    const t = def.tables.find((x) => x.fields.some((f) => f.type === 'file'))!;
    const fileField = t.fields.find((f) => f.type === 'file')!;
    const a = unwrap(await user.putFile(new TextEncoder().encode('%PDF-1.7 a'), 'application/pdf', 'Vertrag.pdf'));
    const b = unwrap(await user.putFile(new TextEncoder().encode('%PDF-1.7 b'), 'application/pdf', 'Vertrag.pdf'));
    const r1 = await create(appId, t.id, { [t.primaryFieldId]: 'Mietvertrag', [fileField.id]: [a] });
    const r2 = await create(appId, t.id, { [t.primaryFieldId]: 'Kaufvertrag', [fileField.id]: [b] });
    await create(appId, t.id, { [t.primaryFieldId]: 'Ohne Datei' });
    const out = await user.exportSharePoint(appId);
    expect(out).toMatchObject({ records: 3, files: 2, missingFiles: 0 });
    const files = unzip(out.bytes, 10_000_000);
    const p1 = `files/T_${t.id.slice(4)}/${r1.id}/Vertrag.pdf`;
    const p2 = `files/T_${t.id.slice(4)}/${r2.id}/Vertrag.pdf`;
    expect(text(files[p1])).toBe('%PDF-1.7 a');
    expect(text(files[p2])).toBe('%PDF-1.7 b');
    const csv = text(files[`data/T_${t.id.slice(4)}.csv`]);
    expect(csv.split('\r\n')[0]!.endsWith(',_Files')).toBe(true);
    expect(csv).toContain(`"[""${p1}""]"`);
    expect(csv).toMatch(/,Ohne Datei,.*,\r\n/);
    const schema = JSON.parse(text(files['schema.json'])) as SpSchema;
    expect(schema.lists.find((l) => l.tableId === t.id)!.attachments).toBe(true);
    expect(spFileName('../a:b?.pdf')).toBe('_a_b_.pdf');
    expect(spFileName('...')).toBe('datei');
  });
});
