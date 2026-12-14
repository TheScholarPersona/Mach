/**
 * Startseite anpassen (ADR-0085): Karten ein-/ausblenden und ordnen, Tabellen für „Fällig“ wählen.
 * Gespeichert als Workspace-Einstellung (pro Gerät, in der Sicherung enthalten, nicht synchronisiert).
 */
import type { DueSource, NexusCardId, NexusSettings } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { dialog } from './exchange.ts';
import { __ } from './i18n.ts';

const CARD_LABEL: Record<NexusCardId, string> = {
  favorites: __('Favoriten'),
  due: __('Fällig'),
  notices: __('Neue Hinweise'),
  health: __('Systemzustand'),
  recent: __('Zuletzt bearbeitet'),
  apps: __('Apps'),
};

export async function openNexusCustomize(api: ForgeApi, settings: NexusSettings, onSaved: () => Promise<void>): Promise<void> {
  const candidates = await api.dueCandidates();
  const { d, form } = dialog('nexus-customize-dialog');
  form.append(el('h2', undefined, __('Startseite anpassen')));

  // Karten
  const order = [...settings.cards.order];
  const hidden = new Set(settings.cards.hidden);
  const cardList = el('ul', 'customize-cards');
  const paintCards = () => {
    cardList.replaceChildren(
      ...order.map((id, i) => {
        const li = el('li', 'customize-card');
        li.dataset.card = id;
        const lab = el('label', 'check');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = !hidden.has(id);
        cb.addEventListener('change', () => (cb.checked ? hidden.delete(id) : hidden.add(id)));
        lab.append(cb, document.createTextNode(` ${CARD_LABEL[id]}`));
        const up = button('↑', 'ghost small', () => move(i, -1), __('Nach oben: {card}', { card: CARD_LABEL[id] }));
        const down = button('↓', 'ghost small', () => move(i, 1), __('Nach unten: {card}', { card: CARD_LABEL[id] }));
        up.disabled = i === 0;
        down.disabled = i === order.length - 1;
        li.append(lab, up, down);
        return li;
      }),
    );
  };
  const move = (i: number, dir: number) => {
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    paintCards();
  };
  paintCards();
  const cardsSet = el('fieldset', 'form-section');
  cardsSet.append(el('legend', undefined, __('Karten')), el('p', 'meta', __('Breite Karten (Fällig, Apps) stehen links, die übrigen rechts – jeweils in dieser Reihenfolge.')), cardList);
  form.append(cardsSet);

  // Fällig
  const dueSet = el('fieldset', 'form-section');
  dueSet.append(el('legend', undefined, __('Fällig')));
  const rows: { read: () => DueSource | null }[] = [];
  if (!candidates.length) dueSet.append(el('p', 'meta', __('Keine Tabelle mit Datumsfeld vorhanden.')));
  else dueSet.append(el('p', 'meta', __('Einträge mit Datum bis in 7 Tagen erscheinen auf der Startseite. Mit einem Erledigt-Feld lassen sie sich dort direkt abhaken.')));
  for (const app of candidates) {
    for (const t of app.tables) {
      const chosen = settings.due.find((s) => s.appId === app.appId && s.tableId === t.tableId);
      const base = chosen ?? t.suggestion;
      const row = el('div', 'customize-due');
      row.dataset.tableId = t.tableId;
      const lab = el('label', 'check');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = !!chosen;
      cb.dataset.role = 'due-source';
      lab.append(cb, document.createTextNode(` ${t.name} · ${app.name}`));
      const dateSel = el('select');
      dateSel.setAttribute('aria-label', __('Datumsfeld für {table}', { table: t.name }));
      for (const f of t.dateFields) dateSel.append(new Option(f.label, f.id, false, f.id === base.dateFieldId));
      const doneSel = el('select');
      doneSel.setAttribute('aria-label', __('Erledigt-Feld für {table}', { table: t.name }));
      doneSel.append(new Option(__('– ohne Abhaken –'), ''));
      for (const f of t.doneFields) doneSel.append(new Option(f.label, f.id, false, f.id === base.doneFieldId));
      const sync = () => {
        dateSel.disabled = doneSel.disabled = !cb.checked;
      };
      cb.addEventListener('change', sync);
      sync();
      const fields = el('div', 'customize-due-fields');
      fields.append(dateSel, doneSel);
      row.append(lab, fields);
      dueSet.append(row);
      rows.push({
        read: () => (cb.checked ? { appId: app.appId, tableId: t.tableId, dateFieldId: dateSel.value, ...(doneSel.value ? { doneFieldId: doneSel.value } : {}) } : null),
      });
    }
  }
  form.append(dueSet);

  const bar = el('div', 'actions');
  const save = button(__('Speichern'), 'primary', async () => {
    const due = rows.map((r) => r.read()).filter((x): x is DueSource => !!x);
    const r = await api.updateNexusSettings({ due, cards: { order, hidden: order.filter((id) => hidden.has(id)) } });
    if (!r.ok) return void toast(r.error.message, 'bad');
    d.close();
    toast(__('Startseite angepasst'));
    await onSaved();
  });
  save.dataset.role = 'nexus-customize-save';
  bar.append(button(__('Abbrechen'), 'ghost', () => d.close()), save);
  form.append(bar);
  d.showModal();
}
