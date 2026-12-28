import type { AppDefinition, RelationDef, RelationChange, TableDef } from '@forge/definition';
import { newTableCsv } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el } from './dom.ts';
import { labeled, input, checkbox } from './controls.ts';
import { pickFile } from './files.ts';
import { __ } from './i18n.ts';

function sheet(dialog: HTMLDialogElement, title: string) {
  const box = el('div', 'form');
  box.append(el('h2', undefined, title));
  const error = el('p', 'form-error');
  error.setAttribute('role', 'alert');
  const actions = el('div', 'form-actions');
  const cancel = button(__('Abbrechen'), 'ghost', () => dialog.close());
  actions.append(cancel);
  dialog.replaceChildren(box);
  if (!dialog.open) dialog.showModal();
  return {
    box,
    error,
    actions,
    finish() {
      box.append(error, actions);
    },
  };
}

export async function csvTableDialog(dialog: HTMLDialogElement, stage: (name: string, headers: string[], rows: string[][]) => Promise<boolean>) {
  const file = await pickFile('.csv,.tsv,.txt,text/csv');
  if (!file) return;
  const ui = sheet(dialog, __('Tabelle aus CSV importieren'));
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error(__('Die Datei überschreitet die maximale Entwurfsgröße von 5 MB.'));
    const { headers, rows } = newTableCsv(new Uint8Array(await file.arrayBuffer()));
    const name = input('text', file.name.replace(/\.[^.]*$/, ''));
    ui.box.append(
      labeled(__('Neue Tabelle'), name),
      el(
        'p',
        undefined,
        __('{cols} Textspalten · {rows} Datensätze. Alle Einträge erhalten beim Veröffentlichen neue interne IDs.', { cols: headers.length, rows: rows.length }),
      ),
    );
    const wrap = el('div', 'list-wrap');
    const preview = el('table', 'grid');
    const header = el('tr');
    for (const h of headers) header.append(el('th', undefined, h));
    preview.append(header);
    for (const row of rows.slice(0, 8)) {
      const tr = el('tr');
      for (const c of row) tr.append(el('td', undefined, c));
      preview.append(tr);
    }
    wrap.append(preview);
    ui.box.append(el('p', 'meta', __('Vorschau der ersten acht Datensätze')), wrap);
    const id = headers.some((h) => h.toLowerCase() === 'id') ? checkbox(__('CSV-Spalte ID als normale Textspalte übernehmen'), false) : null;
    if (id) ui.box.append(id.root);
    const add = button(__('Tabelle in Entwurf übernehmen'), 'primary', async () => {
      add.disabled = true;
      try {
        if (await stage(name.value, headers, rows)) dialog.close();
        else ui.error.textContent = document.getElementById('toast')?.textContent || __('Entwurf konnte nicht gespeichert werden.');
      } finally {
        add.disabled = !!id && !id.box.checked;
      }
    });
    if (id) {
      add.disabled = true;
      id.box.onchange = () => {
        add.disabled = !id.box.checked;
      };
    }
    ui.actions.append(add);
  } catch (e) {
    ui.error.textContent = (e as Error).message;
  }
  ui.finish();
}

async function recordLabels(api: ForgeApi, appId: string, t: TableDef, all = false) {
  const labels = new Map<string, string>();
  let offset = 0;
  for (;;) {
    const page = await api.query(appId, { tableId: t.id, scope: all ? 'all' : 'alive', offset, limit: 500 });
    for (const r of page.records) labels.set(r.id, String(r.values[t.primaryFieldId] ?? r.id));
    offset += page.records.length;
    if (!page.records.length || offset >= page.total) return labels;
  }
}

export async function relationDialog(
  dialog: HTMLDialogElement,
  api: ForgeApi,
  active: AppDefinition,
  draft: AppDefinition,
  rel: RelationDef,
  retarget: boolean,
  stage: (c: RelationChange) => Promise<boolean>,
) {
  const original = active.relations?.find((r) => r.id === rel.id);

  const src = draft.tables.find((t) => t.id === rel.from.tableId)!;
  const old = draft.tables.find((t) => t.id === rel.to.tableId)!;
  const field = src.fields.find((f) => f.id === rel.from.fieldId)!;
  const ui = sheet(dialog, retarget ? __('Zieltabelle ändern') : __('Beziehung lösen'));
  ui.box.append(el('strong', undefined, src.name + ' · ' + field.label + ' → ' + old.name));
  const info = el('p');
  ui.box.append(
    info,
    el(
      'p',
      'meta',
      __('Beim Veröffentlichen verschwinden die bisherigen Verknüpfungen und das bisherige Rückwärtsfeld aus aktiven Formularen. Quell- und Zieldatensätze bleiben erhalten. Unter „Daten & Sicherung → Schnappschüsse“ lässt sich der gesamte Arbeitsbereich auf den Stand vor der Veröffentlichung zurücksetzen.'),
    ),
  );
  if (rel.to.inverseFieldId) {
    const inverse = old.fields.find((f) => f.id === rel.to.inverseFieldId);
    ui.box.append(el('p', 'meta', __('Bisheriges Rückwärtsfeld: ') + old.name + ' · ' + (inverse?.label ?? rel.to.inverseFieldId)));
  }
  try {
    const usage = original ? await api.relationUsage(active.app.id, rel.id) : { count: 0, targets: [], fingerprint: '' };
    info.textContent = (usage.count === 1 ? __('1 betroffene Zuordnung, einschließlich Papierkorb.') : __('{n} betroffene Zuordnungen, einschließlich Papierkorb.', { n: usage.count }));
    const target = el('select');
    const mappings = el('div', 'form-grid');
    const controls = new Map<string, HTMLSelectElement>();
    const add = button(__('Änderung in Entwurf übernehmen'), 'primary', async () => {
      add.disabled = true;
      try {
        if (
          await stage({
            relationId: rel.id,
            target: retarget ? target.value : null,
            fingerprint: usage.fingerprint,
            mapping: Object.fromEntries([...controls].map(([id, c]) => [id, c.value])),
          })
        )
          dialog.close();
        else ui.error.textContent = document.getElementById('toast')?.textContent || __('Beziehungsentwurf konnte nicht gespeichert werden.');
      } finally {
        add.disabled = false;
      }
    });
    if (retarget) {
      target.add(new Option(__('Bitte auswählen'), ''));
      for (const t of draft.tables.filter((t) => t.id !== old.id && !t.archived)) target.add(new Option(t.name, t.id));
      // Erst laden, dann zeigen: Eine Auswahl, die vor target.onchange kommt, bliebe ohne Zuordnungen
      const oldLabels = usage.count ? await recordLabels(api, active.app.id, old, true) : new Map<string, string>();
      const validate = () => {
        add.disabled = !target.value || controls.size !== usage.targets.length || [...controls.values()].some((c) => !c.value);
      };
      target.onchange = async () => {
        const id = target.value;
        add.disabled = true;
        controls.clear();
        mappings.replaceChildren();
        const t = active.tables.find((x) => x.id === id);
        const choices = t ? await recordLabels(api, active.app.id, t) : new Map<string, string>();
        if (id !== target.value) return;
        for (const prev of usage.targets) {
          const c = el('select');
          c.add(new Option(__('Bitte zuordnen'), ''));
          for (const [key, name] of choices) c.add(new Option(name + ' · ' + key, key));
          controls.set(prev, c);
          c.onchange = validate;
          mappings.append(labeled((oldLabels.get(prev) ?? prev) + ' · ' + prev, c));
        }
        validate();
      };
      validate();
      ui.box.append(labeled(__('Neue Zieltabelle'), target), mappings);
    }
    ui.box.append(
      el(
        'p',
        'meta',
        (retarget
          ? __('Das Quellfeld behält seinen Platz in Listen und Formularen. Filter, Bedingungen und Indizes mit alten Bezugspunkten werden entfernt. Das Rückwärtsfeld wird am neuen Ziel angelegt, wenn es bisher eines gab.')
          : __('Die bisherigen Felder und ihre Verwendungen in Ansichten, Filtern, Indizes und Formularlayouts werden entfernt.')) +
          __(' Prüfen Sie die Layouts im Entwurf. Abhängige Formeln, Dashboards oder Automationen müssen vorab angepasst werden.'),
      ),
    );
    const keys = [rel.id, rel.from.fieldId, rel.to.inverseFieldId].filter(Boolean);
    const uses = (item: unknown) => keys.some((k) => JSON.stringify(item).includes(JSON.stringify(k)));
    const affected = [
      ...(draft.views ?? []).filter(uses).map((v) => __('Ansicht „{name}“', { name: v.name })),
      ...(draft.forms ?? []).filter(uses).map((f) => __('Formular „{name}“', { name: f.name })),
      ...(draft.dashboards ?? []).filter(uses).map((d) => __('Dashboard „{name}“', { name: d.name })),
      ...(draft.automations ?? []).filter(uses).map((a) => __('Automation „{name}“', { name: a.name })),
      ...draft.tables.flatMap((t) => [
        ...t.fields.filter((f) => f.type === 'formula' && uses(f.options)).map((f) => __('Formel „{name}“', { name: t.name + ' · ' + f.label })),
        ...t.fields.filter((f) => f.type === 'rollup' && uses(f.options)).map((f) => __('Zusammenfassung „{name}“', { name: t.name + ' · ' + f.label })),
        ...(t.indexes ?? []).filter(uses).map((i) => __('Index {id} in „{table}“', { id: i.id, table: t.name })),
      ]),
    ];
    ui.box.append(
      el(
        'p',
        'meta',
        affected.length
          ? __('Betroffene Definitionen: {list}', { list: affected.join(', ') })
          : __('Keine weiteren Verwendungen in gespeicherten Ansichten, Formularen, Indizes, Formeln, Dashboards oder Automationen gefunden.'),
      ),
    );
    ui.actions.append(add);
  } catch (e) {
    ui.error.textContent = (e as Error).message;
  }
  ui.finish();
}
