import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { openWorkspace, type ReferencePoint } from '@forge/data-engine';
import { unwrap } from '@forge/foundation';
import { ForgeService } from '../src/index.ts';

it('Eine Entscheidung verweist auf Wiki, Gespräch und Dokument; Löschen, Wiederherstellen und Lösen ändern keine anderen Einträge', async () => {
  const storage = await createMemoryStorage();
  const ws = unwrap(await openWorkspace(storage));
  const service = new ForgeService(ws, { forgeVersion: 'test', openTempStorage: createMemoryStorage });
  const api = service.session({ actor: 'test', role: 'designer', origin: 'ui' });
  async function table(template: string, key: string) {
    const file = JSON.parse(
      readFileSync(new URL('../../../schema/templates/' + template + '.forgetemplate.json', import.meta.url), 'utf8'),
    );
    const { appId } = unwrap(await api.installTemplate(file));
    const t = (await api.getDefinition(appId)).tables.find((t) => t.key === key)!;
    return { appId, tableId: t.id, t };
  }
  async function first(template: string, key: string) {
    const { appId, tableId } = await table(template, key);
    const record = (await api.query(appId, { tableId })).records[0]!;
    return { appId, tableId, recordId: record.id };
  }
  async function make(template: string, key: string, fields: Record<string, string>) {
    const { appId, tableId, t } = await table(template, key);
    const values = Object.fromEntries(Object.entries(fields).map(([k, v]) => [t.fields.find((f) => f.key === k)!.id, v]));
    const r = await api.execute({ type: 'record.create', appId, tableId, values });
    if (!r.ok) throw Error(r.error.message);
    return { appId, tableId, recordId: r.record!.id };
  }
  const decision = await first('leadership', 'entscheidungen');
  const wiki = await first('wiki', 'seiten');
  const doc = await make('dokumententresor', 'dokumente', { titel: 'Angebot' });
  const lea = await make('crm', 'kontakte', {
    name: 'Lea',
    verlauf: '[{"id":"kaffee","date":"2026-02-12","kind":"Treffen"}]',
    termine: '[{"id":"umzug","reason":"Nachfragen","date":"2026-04-05"}]',
  });
  const talk = { ...lea, part: 'verlauf/kaffee' };
  const promise = { ...lea, part: 'termine/umzug' };
  const record = (p: ReferencePoint) => api.getRecord(p.appId, p.tableId, p.recordId);
  const original = await Promise.all([decision, wiki, doc, lea].map(record));
  for (const target of [wiki, doc, talk, talk]) unwrap(await api.editAppReference(decision, target, false));
  unwrap(await api.editAppReference(promise, doc, false));
  expect(await api.appReferences(decision)).toHaveLength(3);
  expect(await api.appReferences(lea)).toHaveLength(2);
  expect(await api.appReferences(talk)).toMatchObject([{ source: decision, incoming: true }]);
  expect((await api.editAppReference(decision, { ...lea, part: 'verlauf/fehlt' }, false)).ok).toBe(false);
  expect(await Promise.all([decision, wiki, doc, lea].map(record))).toEqual(original);
  const snapshot = await storage.snapshot();
  expect((await api.execute({ type: 'record.delete', ...doc })).ok).toBe(true);
  expect(await api.referenceInfo(doc)).toBeNull();
  expect(await record(decision)).toEqual(original[0]);
  expect(await api.appReferences(decision)).toHaveLength(3);
  expect((await api.execute({ type: 'record.restore', ...doc })).ok).toBe(true);
  expect((await api.referenceInfo(doc))?.label).toContain('Angebot');
  unwrap(await api.editAppReference(decision, talk, true));
  expect(await api.appReferences(talk)).toEqual([]);
  expect(await record(lea)).toEqual(original[3]);
  unwrap(await api.restoreVerified(snapshot));
  expect(await api.appReferences(talk)).toHaveLength(1);
});
