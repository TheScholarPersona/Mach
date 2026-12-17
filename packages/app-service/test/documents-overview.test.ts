import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService, docKind, docMatches, documentQueryProblem } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', docs: 'fld_dokumente01', name: 'fld_7c9v1b3n5m', foto: 'fld_halterfoto1' };

async function setup() {
  const now = { t: Date.parse('2026-12-15T12:00:00.000Z') };
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  def.tables[0]!.fields.push({ id: F.docs, key: 'dokumente', label: 'Dokumente', type: 'file', options: { maxFiles: 5 } });
  def.tables[1]!.fields.push({ id: F.foto, key: 'foto', label: 'Foto', type: 'image' });
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => (now.t += 1000) } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs: new MemoryBlobStore(), openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(def));
  return { user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}
const bytes = (s: string) => new TextEncoder().encode(s);
// kleinstes gültiges PNG (1×1)
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

describe('Dokumente zentral (ADR-0090)', () => {
  it('Dateiart aus MIME-Typ und Endung; Suche ohne Groß-/Kleinschreibung und Akzente; Anfrage prüfen', () => {
    expect(docKind('image/png', 'a.png')).toBe('image');
    expect(docKind('application/pdf', 'a')).toBe('pdf');
    expect(docKind('application/octet-stream', 'Scan.PDF')).toBe('pdf');
    expect(docKind('text/markdown', 'notiz.md')).toBe('text');
    expect(docKind('application/octet-stream', 'quellen.bib')).toBe('text');
    expect(docKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx')).toBe('office');
    expect(docKind('application/octet-stream', 'Tabelle.numbers')).toBe('office');
    expect(docKind('application/zip', 'archiv.zip')).toBe('other');
    expect(docMatches('', 'x', 'y')).toBe(true);
    expect(docMatches('ubersicht rechnung', 'Rechnung Übersicht.pdf', '')).toBe(true);
    expect(docMatches('vertrag m-d', 'Vertrag.pdf', 'M-D 1')).toBe(true);
    expect(docMatches('vertrag fehlt', 'Vertrag.pdf', 'M-D 1')).toBe(false);
    expect(documentQueryProblem({ kind: 'pdf', text: 'x' })).toBeNull();
    expect(documentQueryProblem({ kind: 'video' as never })?.code).toBe('documents.kind');
    expect(documentQueryProblem({ text: 'x'.repeat(201) })?.code).toBe('documents.text');
  });

  it('alle Dateien aus allen Tabellen: Arten, Suche, Filter nach Art und App; Papierkorb fehlt', async () => {
    const { user } = await setup();
    const put = async (data: Uint8Array, mime: string, name: string) => unwrap(await user.putFile(data, mime, name));
    const vertrag = await put(bytes('Vertrag'), 'application/pdf', 'Vertrag.pdf');
    const notiz = await put(bytes('Notiz'), 'text/plain', 'Notiz.txt');
    const rechnung = await put(bytes('Rechnung'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Rechnung Übersicht.docx');
    const archiv = await put(bytes('Archiv'), 'application/zip', 'archiv.zip');
    const foto = await put(PNG, 'image/png', 'Portrait.png');
    const create = async (tableId: string, values: Record<string, unknown>) => {
      const r = await user.execute({ type: 'record.create', appId: APP, tableId, values: values as never });
      if (!r.ok) throw Error(r.error.message);
      return r.record!;
    };
    await create(FZ, { [F.kz]: 'M-D 1', [F.hersteller]: 'VW', [F.docs]: [vertrag, notiz] });
    await create(FZ, { [F.kz]: 'M-D 2', [F.hersteller]: 'BMW', [F.docs]: [rechnung, vertrag] });
    await create(HA, { [F.name]: 'Anna', [F.foto]: [foto] });
    const weg = await create(FZ, { [F.kz]: 'M-D 3', [F.hersteller]: 'Audi', [F.docs]: [archiv] });
    unwrap(await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: weg.id, expectedVersion: weg.version } as never).then((r) => (r.ok ? { ok: true as const, value: r } : r)));

    const all = unwrap(await user.documents());
    expect(all.items.map((d) => `${d.label}:${d.name}`).sort()).toEqual(['Anna:Portrait.png', 'M-D 1:Notiz.txt', 'M-D 1:Vertrag.pdf', 'M-D 2:Rechnung Übersicht.docx', 'M-D 2:Vertrag.pdf']);
    expect(all.items[0]!.label).toBe('Anna'); // zuletzt geändert zuerst
    expect(all.total).toBe(5);
    expect(all.files).toBe(4); // gleicher Vertrag in zwei Einträgen zählt einmal
    expect(all.bytes).toBe(bytes('Vertrag').length + bytes('Notiz').length + bytes('Rechnung').length + PNG.length);
    expect(all.kinds).toEqual({ image: 1, pdf: 2, text: 1, office: 1, other: 0 });
    expect(all.apps).toEqual([{ appId: APP, appName: expect.any(String), count: 5 }]);
    expect(all.items.find((d) => d.name === 'Portrait.png')).toMatchObject({ tableId: HA, fieldId: F.foto, fieldLabel: 'Foto', kind: 'image', mime: 'image/png', ref: foto });

    const pdf = unwrap(await user.documents({ kind: 'pdf' }));
    expect(pdf.items.map((d) => d.label).sort()).toEqual(['M-D 1', 'M-D 2']);
    expect(pdf.kinds.office).toBe(1); // Zähler je Art ohne den Art-Filter
    expect(pdf.apps[0]!.count).toBe(2);
    expect(unwrap(await user.documents({ text: 'übersicht' })).items.map((d) => d.name)).toEqual(['Rechnung Übersicht.docx']);
    expect(unwrap(await user.documents({ text: 'm-d 1' })).total).toBe(2);
    expect(unwrap(await user.documents({ appId: 'app_gibtsnicht1' })).items).toEqual([]);

    const bad = await user.documents({ kind: 'video' as never });
    expect(!bad.ok && bad.error.code).toBe('documents.kind');
    const long = await user.documents({ text: 'x'.repeat(201) });
    expect(!long.ok && long.error.code).toBe('documents.text');
  });
});
