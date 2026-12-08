import type { ReferencePoint } from '@forge/data-engine';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';

export function referencePanel(api: ForgeApi, source: ReferencePoint, open: (point: ReferencePoint) => void) {
  const panel = el('details', 'data-panel app-references');
  panel.addEventListener('input', (e) => e.stopPropagation());
  const body = el('div');
  panel.append(el('summary', undefined, __('Verweise zwischen Apps')), body);
  const action = (label: string, run: () => Promise<void>) =>
    button(label, 'ghost', () => run().catch(() => toast(__('Verweise konnten nicht geladen werden.'), 'bad')));
  async function list() {
    const links = await api.appReferences(source);
    const owner =
      !source.part && links.some((link) => (link.incoming ? link.target : link.source).part) ? await api.referenceInfo(source) : null;
    const rows = document.createDocumentFragment();
    if (!links.length) rows.append(el('p', 'meta', __('Noch keine Verweise.')));
    for (const link of links) {
      const other = link.incoming ? link.source : link.target;
      const info = await api.referenceInfo(other);
      const row = el('div', 'diag-actions');
      row.append(el('span', undefined, link.incoming ? __('Verweis von') : __('Verweist auf')));
      const ownPart = (link.incoming ? link.target : link.source).part;
      if (owner && ownPart)
        row.append(el('span', 'meta', owner.parts.find((p) => p.id === ownPart)?.label ?? __('Untereintrag nicht verfügbar')));
      if (info) row.append(button(info.label, 'link-button', () => open(other)));
      else row.append(el('span', undefined, __('Eintrag nicht verfügbar')));
      row.append(
        action(__('Verweis lösen'), async () => {
          const r = await api.editAppReference(link.source, link.target, true);
          if (!r.ok) return toast(r.error.message, 'bad');
          await list();
        }),
      );
      rows.append(row);
    }
    body.replaceChildren(rows, action(__('Verweis hinzufügen'), apps));
  }
  function stage(title: string) {
    body.replaceChildren(el('p', undefined, title), action(__('Abbrechen'), list));
  }
  async function apps() {
    const choices = (await api.listApps()).filter((a) => a.id !== source.appId);
    stage(choices.length ? __('Ziel-App wählen') : __('Für einen Verweis wird eine weitere App mit Datensätzen benötigt.'));
    for (const app of choices)
      body.append(
        action(app.name, async () => {
          const def = await api.getDefinition(app.id);
          stage(__('Zieltabelle wählen'));
          for (const table of def.tables.filter((t) => !t.archived)) body.append(action(table.name, () => records(app.id, table.id)));
        }),
      );
  }
  async function records(appId: string, tableId: string) {
    stage(__('Zieleintrag wählen'));
    const search = el('input');
    search.type = 'search';
    search.setAttribute('aria-label', __('Zieleintrag suchen'));
    search.placeholder = __('Zieleintrag suchen');
    search.onkeydown = (e) => {
      if (e.key === 'Enter') e.preventDefault();
    };
    const results = el('div');
    body.append(search, results);
    let seq = 0;
    async function find() {
      const n = ++seq;
      const hits = await api.recordOptions(appId, tableId, search.value, !!search.value);
      if (seq !== n) return;
      results.replaceChildren();
      if (!hits.length) results.append(el('p', undefined, __('Keine Treffer.')));
      for (const h of hits)
        results.append(
          action(h.label, async () => {
            const target = { appId, tableId, recordId: h.id };
            const info = await api.referenceInfo(target);
            if (!info) return toast(__('Eintrag nicht verfügbar'), 'bad');
            stage(info.label);
            const part = el('select');
            if (info.parts.length) {
              part.setAttribute('aria-label', __('Kontakt, Gespräch oder Erinnerung'));
              part.append(new Option(__('Kontakt'), ''));
              for (const entry of info.parts) part.append(new Option(entry.label, entry.id));
              body.append(part);
            }
            body.append(
              action(__('Verweis speichern'), async () => {
                const r = await api.editAppReference(source, { ...target, ...(part.value ? { part: part.value } : {}) }, false);
                if (!r.ok) return toast(r.error.message, 'bad');
                await list();
              }),
            );
          }),
        );
    }
    search.oninput = () => void find().catch(() => toast(__('Suche fehlgeschlagen'), 'bad'));
    await find();
  }
  panel.ontoggle = () => {
    if (panel.open) void list().catch(() => toast(__('Verweise konnten nicht geladen werden.'), 'bad'));
  };
  return panel;
}
