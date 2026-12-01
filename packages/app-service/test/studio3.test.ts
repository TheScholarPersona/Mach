import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService, parseStudio3Schemas } from '../src/index.ts';

/** Nachbau der Studio-3.0-Konvention (wie im Modul „Project Leadership“) – Code wird nie ausgeführt. */
const MODULE = `<!doctype html><title>Mini-OS</title><script>
(()=>{'use strict';
const $=s=>document.querySelector(s);
// Hilfsfeld-Fabrik und gemeinsame Felder
const F=(key,label,type='text',options=null)=>({key,label,type,options}),project=F('projectId','Projekt','ref','projects'),owner=F('owner','Verantwortlich'),level=['Niedrig','Mittel','Hoch'];
const schemas={
portfolios:{label:'Portfolios',fields:[F('name','Name'),owner]},
projects:{label:'Projekte',fields:[F('name','Projektname'),F('portfolioId','Portfolio','ref','portfolios'),F("health","Status",'select',['Grün','Gelb','Rot']),F('budget','Budget EUR','number'),F('target','Zieltermin','date'),F('description','Charter','textarea')]},
tasks:{label:'Aufgaben',fields:[F('title','Titel'),project,F('dependsOn','Vorgängeraufgabe','ref','tasks'),F('prio','Priorität','select',level),F('top3','Top 3','checkbox'),F('hours','Stunden','number')]}};
schemas.slides={label:'Folien',fields:[F('title','Name'),F('data','Paket','archive')]};
window.addEventListener('load',()=>{ document.body.innerHTML = '<p>x</p>' });
})();
</script>`;

const DATA = {
  version: 4,
  portfolios: [{ id: 'pf1', name: 'Digital', owner: 'A' }],
  projects: [
    { id: 'p1', name: 'Portal', portfolioId: 'pf1', health: 'Rot', budget: 1200.5, target: '2027-03-31', description: 'Text' },
    { id: 'p2', name: 'Daten', portfolioId: 'gibt-es-nicht', health: 'Lila', target: 'kein Datum' },
  ],
  tasks: [
    { id: 't1', title: 'Konzept', projectId: 'p1', prio: 'Hoch', top3: true, hours: 4 },
    { id: 't2', title: 'Umsetzung', projectId: 'p1', dependsOn: 't1', hours: 12 },
  ],
  slides: [{ id: 's1', title: 'Deck', data: 'binär' }],
};

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const { id } = unwrap(await designer.importHtmlApp({ bytes: new TextEncoder().encode(MODULE), fileName: 'mini.html' }));
  unwrap(await user.saveHtmlState(id, { set: { 'forge:studio3:leadership': JSON.stringify(DATA) }, remove: [] }));
  return { designer, user, id };
}

describe('Umwandlung von Studio-3.0-Modulen (Stufe K1b)', () => {
  it('Parser liest Register ohne Ausführung; fremde Aufrufe werden nicht ausgewertet', () => {
    const r = parseStudio3Schemas(MODULE);
    expect(r && !('error' in r) && r.schemas.map((s) => [s.key, s.fields.map((f) => f.key)])).toEqual([
      ['portfolios', ['name', 'owner']],
      ['projects', ['name', 'portfolioId', 'health', 'budget', 'target', 'description']],
      ['tasks', ['title', 'projectId', 'dependsOn', 'prio', 'top3', 'hours']],
      ['slides', ['title', 'data']],
    ]);
    expect(parseStudio3Schemas('<p>keine Register</p>')).toBeNull();
    const evil = MODULE.replace("owner=F('owner','Verantwortlich')", "owner=alert(1)");
    expect(parseStudio3Schemas(evil)).toEqual({ error: 'Aufruf von alert wird nicht ausgewertet' });
  });

  it('Vorschau, Umwandeln mit Daten, Verknüpfungen (auch innerhalb einer Tabelle), Ablösen', async () => {
    const { designer, user, id } = await setup();
    const p = unwrap(await designer.htmlConversionPreview(id));
    expect(p.report.tables.map((t) => [t.name, t.records])).toEqual([['Portfolios', 1], ['Projekte', 2], ['Aufgaben', 2], ['Folien', 1]]);
    expect(p.report.skipped).toEqual(['Folien · Paket: Typ „archive“ wird nicht übernommen']);
    expect(p.report.droppedValues).toBe(2); // Verweis auf unbekanntes Portfolio, ungültiges Datum („Lila“ wird eine neue Option)
    const r = unwrap(await designer.convertHtmlApp(id, { name: 'Mini OS' }));
    expect([r.records, r.archived, r.dataError]).toEqual([6, true, undefined]);
    const def = await designer.getDefinition(r.appId);
    const t = (n: string) => def.tables.find((x) => x.name === n)!;
    const f = (tn: string, l: string) => t(tn).fields.find((x) => x.label === l)!;
    expect(f('Projekte', 'Budget EUR').type).toBe('currency');
    expect(f('Aufgaben', 'Stunden').type).toBe('integer');
    expect(f('Projekte', 'Status').options?.choices?.map((c) => [c.label, c.color ?? null])).toEqual([['Grün', 'green'], ['Gelb', 'amber'], ['Rot', 'red'], ['Lila', null]]);
    expect(def.relations?.length).toBe(3);
    const tasks = (await user.query(r.appId, { tableId: t('Aufgaben').id, limit: 10 })).records;
    const t2 = tasks.find((x) => x.values[f('Aufgaben', 'Titel').id] === 'Umsetzung')!;
    const t1 = tasks.find((x) => x.values[f('Aufgaben', 'Titel').id] === 'Konzept')!;
    expect(t2.values[f('Aufgaben', 'Vorgängeraufgabe').id]).toBe(t1.id);
    expect(t1.values[f('Aufgaben', 'Top 3').id]).toBe(true);
    const projects = (await user.query(r.appId, { tableId: t('Projekte').id, limit: 10 })).records;
    const portal = projects.find((x) => x.values[f('Projekte', 'Projektname').id] === 'Portal')!;
    expect([portal.values[f('Projekte', 'Budget EUR').id], portal.values[f('Projekte', 'Zieltermin').id]]).toEqual([120_050n, '2027-03-31']);
    expect(t2.values[f('Aufgaben', 'Projekt').id]).toBe(portal.id);
    // Abgelöst: HTML-App speichert nichts mehr; Aufheben möglich
    const list = await user.listHtmlApps();
    expect([list[0]!.archived, list[0]!.replacedBy]).toEqual([true, r.appId]);
    const s = await user.saveHtmlState(id, { set: { a: '1' } });
    expect(!s.ok && s.error.code).toBe('html.archived');
    unwrap(await designer.unarchiveHtmlApp(id));
    expect((await user.saveHtmlState(id, { set: { a: '1' } })).ok).toBe(true);
  });

  it('Nicht umwandelbare Datei und Rechte', async () => {
    const { designer, user } = await setup();
    const { id } = unwrap(await designer.importHtmlApp({ bytes: new TextEncoder().encode('<!doctype html><p>Hallo</p>') }));
    const p = await designer.htmlConversionPreview(id);
    expect(!p.ok && p.error.code).toBe('html.not_convertible');
    expect((await user.convertHtmlApp(id)).ok).toBe(false);
  });
});
