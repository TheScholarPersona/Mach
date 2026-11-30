/**
 * Vorlagen in der Oberfläche (Stufe E3): Dialog „Neue App“ mit Vorlagengalerie und Dialog „Als Vorlage“ im Studio.
 * Dateien von außen gelten als nicht vertrauenswürdig – geprüft wird im Kern (parseTemplate + loadDefinition).
 */
import type { AppTemplate } from '@forge/definition';
import type { ForgeApi } from '../worker/protocol.ts';
import { builtinTemplates } from '../templates/index.ts';
import { checkbox, input, labeled } from './controls.ts';
import { button, el, toast } from './dom.ts';
import { deliver, pickFile } from './files.ts';

export interface NewAppResult {
  appId: string;
  /** Leere App → Studio; aus Vorlage → Daten. */
  mode: 'data' | 'studio';
}

function sheet(): HTMLDialogElement {
  const d = el('dialog', 'sheet');
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  return d;
}

/**
 * „Neue App“: leer (Name) oder aus einer Vorlage (eingebaut, gespeichert, Datei).
 * `createEmpty` legt eine leere App an (bestehende Logik in main.ts).
 */
export function openNewAppDialog(api: ForgeApi, createEmpty: (name: string) => Promise<string | null>): Promise<NewAppResult | null> {
  return new Promise((resolve) => {
    const d = sheet();
    let done = false;
    const finish = (r: NewAppResult | null) => {
      if (done) return;
      done = true;
      d.close();
      resolve(r);
    };
    d.addEventListener('close', () => finish(null));

    const form = el('form', 'form new-app');
    form.append(el('h2', undefined, 'Neue App'));
    // Leere App (wie bisher)
    const i = el('input');
    i.type = 'text';
    i.id = 'new-app-name';
    i.placeholder = 'Name der neuen App';
    const l = el('label', 'field-label', 'Name');
    l.htmlFor = i.id;
    const field = el('div', 'field');
    field.append(l, i);
    const ok = el('button', 'primary', 'Anlegen');
    ok.type = 'submit';
    const emptyRow = el('div', 'new-app-empty');
    emptyRow.append(field, ok);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = i.value.trim();
      if (!name) return void i.focus();
      const id = await createEmpty(name);
      if (id) finish({ appId: id, mode: 'studio' });
    });

    // Galerie
    const gallery = el('section', 'template-gallery');
    gallery.append(el('h3', undefined, 'Oder aus einer Vorlage'), el('p', 'meta', 'Der Name oben ersetzt den Namen der Vorlage (optional).'));
    const grid = el('div', 'template-grid');
    gallery.append(grid);

    const install = async (t: AppTemplate, withData: boolean) => {
      const r = await api.installTemplate(t, { ...(i.value.trim() ? { name: i.value.trim() } : {}), withData });
      if (!r.ok) return toast(r.error.message, 'bad');
      if (r.value.dataError) toast(`App angelegt, Beispieldaten nicht übernommen: ${r.value.dataError}`, 'bad');
      else toast(r.value.records ? `App angelegt mit ${r.value.records} Beispieleinträgen` : 'App angelegt');
      finish({ appId: r.value.appId, mode: 'data' });
    };
    const card = (t: AppTemplate, kind: 'builtin' | 'saved', onDelete?: () => Promise<void>) => {
      const c = el('article', 'template-card');
      c.dataset.template = t.template.name;
      const head = el('div', 'template-head');
      head.append(el('h4', undefined, t.template.name), el('span', 'tag', kind === 'builtin' ? 'eingebaut' : 'gespeichert'));
      c.append(head);
      if (t.template.description) c.append(el('p', 'meta', t.template.description));
      const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
      const counts = el('p', 'meta', [n(t.definition.tables.length, 'Tabelle', 'Tabellen'), n((t.definition.views ?? []).length, 'Ansicht', 'Ansichten'), n((t.definition.dashboards ?? []).length, 'Dashboard', 'Dashboards')].join(' · '));
      c.append(counts);
      const sampleCount = Object.values(t.sampleData ?? {}).reduce((n, rows) => n + rows.length, 0);
      const withData = sampleCount ? checkbox(`mit ${sampleCount} Beispieleinträgen`, true) : null;
      const actions = el('div', 'template-actions');
      if (withData) actions.append(withData.root);
      actions.append(button('Verwenden', 'primary small', () => install(t, withData?.box.checked ?? false)));
      if (onDelete) actions.append(button('Löschen', 'ghost small danger', onDelete));
      c.append(actions);
      return c;
    };
    for (const t of builtinTemplates()) grid.append(card(t, 'builtin'));
    void api.listTemplates().then(async (saved) => {
      for (const s of saved) {
        const t = await api.getTemplate(s.id);
        if (!t.ok) continue;
        const c = card(t.value, 'saved', async () => {
          const r = await api.deleteTemplate(s.id);
          if (r.ok) {
            c.remove();
            toast(`Vorlage „${s.name}“ gelöscht`);
          } else toast(r.error.message, 'bad');
        });
        grid.append(c);
      }
    });
    const fromFile = button('Vorlage aus Datei …', 'ghost', async () => {
      const f = await pickFile('.json,application/json');
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) return toast('Datei größer als 8 MB', 'bad');
      let parsed: unknown;
      try {
        parsed = JSON.parse(await f.text());
      } catch {
        return toast('Datei ist kein gültiges JSON', 'bad');
      }
      await install(parsed as AppTemplate, true);
    });
    fromFile.dataset.role = 'template-file';
    gallery.append(fromFile);

    const actions = el('div', 'form-actions');
    actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => finish(null)));
    form.append(emptyRow, gallery, actions);
    d.append(form);
    d.showModal();
    i.focus();
  });
}

/** Studio: aktuelle (veröffentlichte) App als Vorlage speichern oder als Datei exportieren. */
export function openSaveTemplateDialog(api: ForgeApi, appId: string, appName: string, hasDraft: boolean): void {
  const d = sheet();
  const form = el('form', 'form');
  form.append(el('h2', undefined, 'Als Vorlage'));
  const grid = el('div', 'form-grid');
  const name = input('text', appName);
  const desc = input('text', '');
  desc.placeholder = 'optional';
  grid.append(labeled('Name der Vorlage', name), labeled('Beschreibung', desc));
  const data = checkbox('Aktuelle Einträge als Beispieldaten mitnehmen', false);
  const hint = el('p', 'meta', 'Ohne Häkchen enthält die Vorlage nur den Aufbau (Tabellen, Felder, Ansichten, Formulare, Dashboards) – keine Daten.');
  data.box.addEventListener('change', () => {
    hint.textContent = data.box.checked ? 'Achtung: Die Vorlage enthält dann Ihre Einträge. Beim Weitergeben einer Datei gehen diese mit.' : 'Ohne Häkchen enthält die Vorlage nur den Aufbau (Tabellen, Felder, Ansichten, Formulare, Dashboards) – keine Daten.';
    hint.className = data.box.checked ? 'meta warn-text' : 'meta';
  });
  form.append(grid, data.root, hint);
  if (hasDraft) form.append(el('p', 'meta', 'Hinweis: Verwendet wird die veröffentlichte Revision, nicht der offene Entwurf.'));
  const err = el('div', 'form-error');
  const build = async () => {
    err.textContent = '';
    const r = await api.exportTemplate(appId, { name: name.value, description: desc.value, withData: data.box.checked });
    if (!r.ok) {
      err.textContent = r.error.message;
      return null;
    }
    return r.value;
  };
  const save = button('Im Arbeitsbereich speichern', 'primary', async () => {
    const t = await build();
    if (!t) return;
    const r = await api.saveTemplate(t);
    if (!r.ok) return void (err.textContent = r.error.message);
    toast(`Vorlage „${t.template.name}“ gespeichert – unter „+ Neue App“ verfügbar`);
    d.close();
  });
  const exportBtn = button('Als Datei exportieren', 'ghost', async () => {
    const t = await build();
    if (!t) return;
    const bytes = new TextEncoder().encode(JSON.stringify(t, null, 2));
    const file = `${t.template.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '') || 'vorlage'}.forgetemplate.json`;
    const res = await deliver({ bytes, fileName: file, mime: 'application/json' });
    if (res !== 'cancelled') toast('Vorlage exportiert');
  });
  const actions = el('div', 'form-actions');
  actions.append(button('Abbrechen', 'ghost', () => d.close()), el('span', 'spacer'), exportBtn, save);
  form.append(err, actions);
  form.addEventListener('submit', (e) => e.preventDefault());
  d.append(form);
  d.showModal();
  name.focus();
}
