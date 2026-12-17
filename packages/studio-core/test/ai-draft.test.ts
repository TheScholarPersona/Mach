import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { ok } from '@forge/foundation';
import { parseTemplate, validateDefinition, type AppDefinition } from '@forge/definition';
import {
  AI_FIELD_TYPE_HELP,
  aiCorrectionPrompt,
  aiDraftGuide,
  aiDraftPrompt,
  aiDraftProposal,
  aiAppStructure,
  aiExtensionProposal,
  buildAiDraft,
  buildFromAiText,
  checkAiDraft,
  extractJson,
  FIELD_TYPE_CATALOG,
  AI_DRAFT_TYPES,
  newAppDefinition,
  parseAiDraft,
  pickAiExample,
  runAiDraft,
  toAiRawDraft,
  type AiRawDraft,
} from '../src/index.ts';

const DIR = new URL('../../../schema/templates/', import.meta.url);
const templates = readdirSync(DIR)
  .filter((f) => f.endsWith('.forgetemplate.json'))
  .map((f) => {
    const p = parseTemplate(JSON.parse(readFileSync(new URL(f, DIR), 'utf8')));
    if (!p.ok) throw new Error(p.error.message);
    return p.value;
  });

const VERTRAG: AiRawDraft = {
  name: 'Verträge',
  description: 'Verträge mit Kunden verwalten',
  tables: [
    { name: 'Kunden', fields: [{ label: 'Firma', type: 'text', required: true }, { label: 'E-Mail', type: 'email' }] },
    {
      name: 'Verträge',
      fields: [
        { label: 'Titel', type: 'text', required: true },
        { label: 'Kunde', type: 'reference', target: 'Kunden', inverse: 'Verträge' },
        { label: 'Status', type: 'single_select', choices: ['Entwurf', 'Genehmigt', 'Gekündigt'] },
        { label: 'Netto', type: 'money' },
        { label: 'Brutto', type: 'formula', formula: '[Netto] * 1.19', resultType: 'currency' },
        { label: 'Ende', type: 'date' },
        { label: 'Genehmigt am', type: 'date' },
      ],
      views: [
        { name: 'Nach Status', type: 'kanban', field: 'Status' },
        { name: 'Laufzeiten', type: 'gantt', field: 'Ende' },
      ],
    },
  ],
  automations: [
    { name: 'Genehmigung datieren', table: 'Verträge', trigger: 'record_updated', fields: ['Status'], when: { field: 'Status', equals: 'Genehmigt' }, action: 'set_fields', set: { 'Genehmigt am': 'today' } },
    { name: 'Ende melden', table: 'Verträge', trigger: 'date_reached', dateField: 'Ende', offsetDays: -30, action: 'notify', message: 'Vertrag endet in 30 Tagen' },
    { name: 'An CRM melden', table: 'Verträge', trigger: 'record_created', action: 'webhook', url: 'https://crm.example.org/hook' },
  ],
  dashboards: [{ name: 'Übersicht', widgets: [{ title: 'Summe netto', type: 'kpi', table: 'Verträge', measure: 'sum', field: 'Netto' }, { title: 'Nach Status', type: 'donut', table: 'Verträge', groupBy: 'Status' }] }],
};

describe('KI-Entwurf: Antwort lesen (ADR-0078)', () => {
  it('findet JSON im Codeblock, hinter Denkabschnitt und mit Text drumherum', () => {
    expect(extractJson('<think>{"x":0}</think>Hier: ```json\n{"a":1}\n``` fertig')).toEqual(ok({ a: 1 }));
    expect(extractJson('Gern! {"a":{"b":2}} Viel Erfolg')).toEqual(ok({ a: { b: 2 } }));
    const bad = extractJson('kein json');
    expect(bad.ok || bad.error.code).toBe('aidraft.no_json');
  });

  it('liest den Rohentwurf, auch in einer Hülle {"app": …}, und meldet fehlende Tabellen', () => {
    const r = parseAiDraft(JSON.stringify({ app: { name: 'X', tables: [{ name: 'A', fields: [{ name: 'Titel', type: 'text' }] }] } }));
    expect(r.ok && r.value.tables[0]!.fields[0]!.label).toBe('Titel');
    const none = parseAiDraft('{"name":"Leer"}');
    expect(none.ok || none.error.code).toBe('aidraft.shape');
  });
});

describe('KI-Entwurf: Normalisierer', () => {
  it('baut aus dem Rohentwurf eine gültige Definition mit neuen IDs', () => {
    const b = buildAiDraft(VERTRAG, { takenKeys: new Set(['vertraege']) });
    expect(b.problems).toEqual([]);
    expect(b.errors).toEqual([]);
    const d = b.definition;
    expect(validateDefinition(d).issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(d.app.key).toBe('vertraege_2');
    expect(d.app.id).toMatch(/^app_/);
    const v = d.tables.find((t) => t.name === 'Verträge')!;
    expect(v.fields.find((f) => f.id === v.primaryFieldId)!.label).toBe('Titel');
    expect(v.fields.find((f) => f.label === 'Netto')!.type).toBe('currency');
    expect(d.relations).toHaveLength(1);
    expect(d.tables.find((t) => t.name === 'Kunden')!.fields.some((f) => f.label === 'Verträge')).toBe(true);
    expect(d.views!.map((x) => x.type)).toEqual(['kanban', 'timeline']);
    expect(d.automations).toHaveLength(3);
    const status = v.fields.find((f) => f.label === 'Status')!;
    const genehmigt = status.options!.choices!.find((c) => c.label === 'Genehmigt')!.id;
    expect(d.automations![0]!.condition).toEqual({ op: 'eq', field: status.id, value: genehmigt });
    expect(d.dashboards![0]!.widgets).toHaveLength(2);
  });

  it('markiert riskante Teile: Webhook und automatisch angelegte Einträge', () => {
    const b = buildAiDraft(VERTRAG);
    expect(b.items.filter((i) => i.risk).map((i) => i.name)).toEqual(['An CRM melden']);
    const c = buildAiDraft({ ...VERTRAG, automations: [{ name: 'Kunde anlegen', table: 'Verträge', trigger: 'record_created', action: 'create_record', targetTable: 'Kunden', set: { Firma: '[Titel]' } }] });
    expect(c.problems).toEqual([]);
    expect(c.items.find((i) => i.kind === 'automation')!.risk).toContain('Kunden');
  });

  it('überspringt Fehlerhaftes mit Ortsangabe und setzt den Rest um', () => {
    const b = buildAiDraft({
      name: 'Fehler',
      tables: [
        {
          name: 'Aufgaben',
          fields: [
            { label: 'Titel', type: 'text' },
            { label: 'Seltsam', type: 'hologramm' },
            { label: 'Projekt', type: 'reference', target: 'Projekte' },
            { label: 'Doppelt', type: 'formula', formula: '[Gibtsnicht] * 2' },
          ],
          views: [{ name: 'Brett', type: 'kanban', field: 'Status' }],
        },
      ],
      automations: [{ name: 'X', table: 'Aufgaben', trigger: 'irgendwann', action: 'notify', message: 'm' }],
    });
    expect(b.problems.map((p) => p.path)).toEqual(['tables[0].fields[1]', 'tables[0].fields[2]', 'tables[0].fields[3]', 'tables[0].views[0]', 'automations[0]']);
    expect(b.problems[0]!.message).toContain('hologramm');
    expect(b.errors).toEqual([]);
    expect(b.definition.tables[0]!.fields.map((f) => f.label)).toEqual(['Titel']);
  });

  it('Formeln dürfen auf spätere Formeln verweisen', () => {
    const b = buildAiDraft({ name: 'F', tables: [{ name: 'P', fields: [{ label: 'Name', type: 'text' }, { label: 'Doppelt', type: 'formula', formula: '[Basis] * 2', resultType: 'decimal' }, { label: 'Basis', type: 'formula', formula: '21', resultType: 'decimal' }] }] });
    expect(b.problems).toEqual([]);
  });

  it('Studio: ergänzt nur – Vorhandenes bleibt mit seinen IDs, nichts wird gelöscht', () => {
    const base = buildAiDraft(VERTRAG).definition;
    const b = buildAiDraft(
      {
        name: 'egal',
        tables: [
          { name: 'Verträge', fields: [{ label: 'Status', type: 'text' }, { label: 'Kündigungsfrist', type: 'integer' }] },
          { name: 'Ansprechpartner', fields: [{ label: 'Name', type: 'text' }, { label: 'Kunde', type: 'reference', target: 'Kunden' }] },
        ],
      },
      { base },
    );
    expect(b.problems).toEqual([]);
    expect(b.errors).toEqual([]);
    expect(b.definition.app.id).toBe(base.app.id);
    for (const t of base.tables) {
      const now = b.definition.tables.find((x) => x.id === t.id)!;
      for (const f of t.fields) expect(now.fields.find((x) => x.id === f.id)).toEqual(f);
    }
    expect(b.items.filter((i) => i.existing).map((i) => i.name)).toEqual(['Verträge', 'Status']);
    expect(b.definition.tables.map((t) => t.name)).toEqual(['Kunden', 'Verträge', 'Ansprechpartner']);
    expect(b.definition.automations).toEqual(base.automations);
  });

  it('Rundlauf: jede eingebaute Vorlage → Rohformat → gültige Definition gleicher Struktur', () => {
    expect(templates.length).toBeGreaterThanOrEqual(9);
    for (const t of templates) {
      const raw = toAiRawDraft(t.definition);
      const b = buildAiDraft(JSON.parse(JSON.stringify(raw)) as AiRawDraft);
      expect({ name: t.template.name, problems: b.problems, errors: b.errors }).toEqual({ name: t.template.name, problems: [], errors: [] });
      const count = (d: AppDefinition) => d.tables.filter((x) => !x.archived).map((x) => `${x.name}:${x.fields.filter((f) => !f.archived && f.type !== 'rollup').length}`);
      expect(count(b.definition)).toEqual(count(t.definition));
    }
  });
});

describe('KI-Entwurf: Auftrag und Korrekturschleife', () => {
  it('der Auftrag nennt jeden Feldtyp des Studios mit Erklärung', () => {
    for (const c of AI_DRAFT_TYPES()) expect(AI_FIELD_TYPE_HELP[c.type], c.type).toBeTruthy();
    expect(AI_DRAFT_TYPES().length).toBe(FIELD_TYPE_CATALOG.length - 1); // ohne Zusammenfassung (ADR-0087)
    const p = aiDraftPrompt({ description: 'Verträge verwalten', example: templates[0]!.definition });
    expect(p).toContain('Verträge verwalten');
    expect(p).toContain('- single_select:');
    expect(p).toContain('Beispiel einer ähnlichen App');
    const s = aiDraftPrompt({ description: 'Kündigungsfrist ergänzen', base: buildAiDraft(VERTRAG).definition });
    expect(s).toContain('Bestehende App');
    expect(s).not.toContain('fld_');
  });

  it('wählt eine passende Vorlage als Beispiel', () => {
    const c = templates.map((t) => ({ name: t.template.name, description: t.template.description, definition: t.definition }));
    expect(pickAiExample('Ich brauche ein Haushaltsbuch für Ausgaben und Einnahmen', c)!.app.name).toMatch(/Haushalt/);
  });

  it('schickt Probleme zurück und übernimmt den korrigierten Entwurf', async () => {
    const answers = [
      'Hier ist der Entwurf: {"name":"Notizen","tables":[{"name":"Notizen","fields":[{"label":"Titel","type":"text"},{"label":"Wichtig","type":"flag"}]}]}',
      '```json\n{"name":"Notizen","tables":[{"name":"Notizen","fields":[{"label":"Titel","type":"text"},{"label":"Wichtig","type":"boolean"}]}]}\n```',
    ];
    const prompts: string[] = [];
    const run = await runAiDraft({
      description: 'Notizen mit Markierung',
      chat: async (p) => {
        prompts.push(p);
        return ok(answers[prompts.length - 1]!);
      },
    });
    expect(run.rounds).toBe(2);
    expect(prompts[1]).toContain('Unbekannter Feldtyp „flag“');
    expect(prompts[1]).toContain('Dein letzter Entwurf');
    expect(run.build!.problems).toEqual([]);
    expect(run.build!.definition.tables[0]!.fields.map((f) => f.type)).toEqual(['text', 'boolean']);
  });

  it('nach der letzten Runde bleibt der beste Teilentwurf mit Problemliste', async () => {
    const run = await runAiDraft({ description: 'x', maxRounds: 2, chat: async () => ok('{"name":"A","tables":[{"name":"A","fields":[{"label":"T","type":"text"},{"label":"B","type":"blub"}]}]}') });
    expect(run.rounds).toBe(2);
    expect(run.build!.problems).toHaveLength(1);
    expect(run.build!.errors).toEqual([]);
  });

  it('Korrekturauftrag und Einfügen-Weg', () => {
    expect(aiCorrectionPrompt('AUFTRAG', 'Text {"a":1}', [{ path: 'tables[0]', message: 'kaputt' }])).toContain('- tables[0]: kaputt');
    const r = buildFromAiText('{"name":"A","tables":[{"name":"A","fields":[{"label":"T","type":"text"}]}]}', { base: newAppDefinition('Basis') });
    expect(r.ok && r.value.definition.tables.map((t) => t.name)).toEqual(['Einträge', 'A']);
  });
  it('MCP-Prüfung (ADR-0079): Anleitung enthält Format und Feldtypen; Prüfung ohne Anlegen mit Inhalt und Problemen', () => {
    const guide = aiDraftGuide();
    expect(guide).toContain('```json');
    expect(guide).toContain('- currency:');
    const good = checkAiDraft({ name: 'Notizen', tables: [{ name: 'Notizen', fields: [{ label: 'Titel', type: 'text' }] }] });
    expect(good.ok && good.value).toMatchObject({ gueltig: true, app: 'Notizen' });
    expect(good.ok && good.value.inhalt.some((i) => i.art === 'table' && i.name === 'Notizen')).toBe(true);
    const bad = checkAiDraft('{"name":"A","tables":[{"name":"A","fields":[{"label":"T","type":"text"},{"label":"B","type":"blub"}]}]}');
    expect(bad.ok && [bad.value.gueltig, bad.value.probleme.length]).toEqual([false, 1]);
    expect(bad.ok && bad.value.naechsterSchritt).toContain('erneut prüfen');
    const broken = checkAiDraft('kein json');
    expect(broken.ok ? '' : broken.error.code).toBe('aidraft.no_json');
  });
  it('Vorschlag aus einem Entwurf (ADR-0080): nur ohne Probleme, mit fertiger Definition und Übersicht', () => {
    const okDraft = aiDraftProposal({ name: 'Lesezeichen', tables: [{ name: 'Lesezeichen', fields: [{ label: 'Titel', type: 'text' }] }] }, { takenKeys: new Set(['lesezeichen']) });
    expect(okDraft.ok && validateDefinition(okDraft.value.definition).valid).toBe(true);
    expect(okDraft.ok && okDraft.value.definition.app.key).not.toBe('lesezeichen');
    expect(okDraft.ok && okDraft.value.inhalt[0]).toMatchObject({ art: 'table', name: 'Lesezeichen' });
    const bad = aiDraftProposal('{"name":"A","tables":[{"name":"A","fields":[{"label":"T","type":"text"},{"label":"B","type":"blub"}]}]}');
    expect(bad.ok ? '' : bad.error.code).toBe('aidraft.invalid');
    expect(bad.ok ? '' : bad.error.message).toContain('app_entwurf_pruefen');
  });
  it('Ergänzung einer bestehenden App (ADR-0081): auf der nächsten Revision, nur Neues; ohne Neues abgelehnt', () => {
    const active = newAppDefinition('Notizen');
    const st = aiAppStructure(active);
    expect(st.struktur.tables[0]!.name).toBe('Einträge');
    const r = aiExtensionProposal({ name: 'Notizen', tables: [{ name: 'Einträge', fields: [{ label: 'Status', type: 'single_select', choices: ['offen', 'erledigt'] }] }] }, active);
    expect(r.ok && r.value.definition.app.revision).toBe(active.app.revision + 1);
    expect(r.ok && r.value.definition.app.id).toBe(active.app.id);
    expect(r.ok && r.value.inhalt).toEqual([expect.objectContaining({ art: 'field', name: 'Status' })]);
    expect(r.ok && validateDefinition(r.value.definition).valid).toBe(true);
    const none = aiExtensionProposal({ name: 'Notizen', tables: [{ name: 'Einträge', fields: [{ label: 'Titel', type: 'text' }] }] }, active);
    expect(none.ok ? '' : none.error.code).toBe('aidraft.nothing_new');
  });
});
