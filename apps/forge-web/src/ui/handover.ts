/**
 * AI Handover (ADR-0062): Markdown mit Auftrag, Kontext, Datenmodell, Regeln, Daten und Antwortformat zum Kopieren in ein Sprachmodell.
 * Vorlagen stehen in der App-Definition (`handovers`) und werden beim Speichern direkt veröffentlicht – nur die Vorlagen ändern sich.
 * Die Vorschau erzeugt der Worker; die Oberfläche setzt nur Text (kein innerHTML).
 */
import type { AppDefinition, HandoverDef, HandoverSection } from '@forge/definition';
import { HANDOVER_DEFAULT_TASK, type HandoverReplyItem, type HandoverReplyResult, type HandoverSpec } from '@forge/app-service';
import { addHandover, removeHandover, updateHandover, type HandoverInput } from '@forge/studio-core';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, confirmBox, el, toast } from './dom.ts';
import { deliver } from './files.ts';
import { dialog } from './exchange.ts';
import { __ } from './i18n.ts';
import { localAiSendButton } from './local-ai.ts';

export interface HandoverContext {
  appId: string;
  /** Wird nach dem Speichern einer Vorlage aktualisiert (`handovers`, Revision). */
  def: AppDefinition;
  /** Geöffnet aus einer Tabelle: diese Tabelle (mit der aktuellen Ansicht) ist vorgewählt. */
  tableId?: string;
  viewId?: string | null;
  /** Fertige Aufträge des Aufrufers (z. B. „Mein Tag“, ADR-0112); der erste ist vorgewählt. */
  presets?: HandoverSpec[];
  /** Nach übernommenen Änderungen (Rückweg) und deren Rückgängig: Ansicht neu laden. */
  onChanged?: () => Promise<void>;
}

const SECTIONS: readonly [HandoverSection, string][] = [
  ['context', __('Kontext (App, Tabellen, Anzahl)')],
  ['model', __('Datenmodell (Felder, Typen, Pflicht, Auswahlwerte, Formeln)')],
  ['rules', __('Regeln (Automationen)')],
  ['data', __('Daten (Einträge)')],
  ['changes', __('Änderungen zurückgeben (IDs und JSON-Format für Vorschläge)')],
];

/** Kennung fertiger Aufträge in der Auswahl; gespeicherte Vorlagen haben IDs mit `hnd_`. */
const PRESET = 'preset:';

/** Vorlagen, die zum Aufruf passen: aus einer Tabelle die mit dieser Tabelle und die für die ganze App; sonst alle. */
export function matchingHandovers(def: AppDefinition, tableId?: string): HandoverDef[] {
  const all = def.handovers ?? [];
  if (!tableId) return all;
  return all.filter((h) => !h.tables?.length || h.tables.some((t) => t.tableId === tableId));
}

function textField(label: string, value: string, rows: number, role: string): { box: HTMLElement; input: HTMLTextAreaElement } {
  const box = el('label', 'field');
  const input = el('textarea');
  input.rows = rows;
  input.value = value;
  input.dataset.role = role;
  box.append(el('span', 'field-label', label), input);
  return { box, input };
}

export function openHandoverDialog(api: ForgeApi, ctx: HandoverContext): void {
  const { d, form } = dialog('handover-dialog');
  form.classList.add('handover');
  const def = ctx.def;
  const tables = def.tables.filter((t) => !t.archived);
  const viewsOf = (tableId: string) => (def.views ?? []).filter((v) => v.tableId === tableId);

  // ---------- Vorlage ----------
  const pick = el('select');
  pick.dataset.role = 'handover-template';
  pick.setAttribute('aria-label', __('Vorlage'));
  const fillPick = (selected: string) => {
    pick.replaceChildren();
    const fresh = el('option', undefined, __('Neues Handover (Standard)'));
    fresh.value = '';
    pick.append(fresh);
    (ctx.presets ?? []).forEach((p, i) => {
      const o = el('option', undefined, p.name);
      o.value = `${PRESET}${i}`;
      pick.append(o);
    });
    for (const h of matchingHandovers(def, ctx.tableId)) {
      const o = el('option', undefined, h.name);
      o.value = h.id;
      pick.append(o);
    }
    pick.value = selected;
  };
  const pickBox = el('label', 'field');
  pickBox.append(el('span', 'field-label', __('Vorlage')), pick);

  const nameIn = el('input');
  nameIn.type = 'text';
  nameIn.maxLength = 120;
  nameIn.dataset.role = 'handover-name';
  const nameBox = el('label', 'field');
  nameBox.append(el('span', 'field-label', __('Name der Vorlage')), nameIn);

  // ---------- Tabellen mit Ansicht und Feldern ----------
  const scope = el('fieldset', 'form-section handover-tables');
  scope.append(el('legend', undefined, __('Tabellen')), el('p', 'meta', __('Ohne Auswahl gilt das Handover für alle Tabellen der App. Die Ansicht bestimmt Filter und Sortierung.')));
  const rows = tables.map((t) => {
    const box = el('div', 'handover-table');
    box.dataset.tableId = t.id;
    const lab = el('label', 'check');
    const on = el('input');
    on.type = 'checkbox';
    on.dataset.role = 'handover-table';
    lab.append(on, el('span', 'field-label', t.name));
    const row = el('details');
    const sum = el('summary', undefined, __('Ansicht und Felder'));
    const view = el('select');
    view.dataset.role = 'handover-view';
    view.setAttribute('aria-label', __('Ansicht für „{table}“', { table: t.name }));
    const all = el('option', undefined, __('Alle Einträge'));
    all.value = '';
    view.append(all);
    for (const v of viewsOf(t.id)) {
      const o = el('option', undefined, __('Ansicht „{view}“', { view: v.name }));
      o.value = v.id;
      view.append(o);
    }
    const fieldsBox = el('div', 'handover-fields');
    const fieldChecks = t.fields
      .filter((f) => !f.archived)
      .map((f) => {
        const lab = el('label', 'check');
        const c = el('input');
        c.type = 'checkbox';
        c.checked = true;
        c.value = f.id;
        c.disabled = f.id === t.primaryFieldId;
        lab.append(c, el('span', 'field-label', f.label));
        fieldsBox.append(lab);
        return c;
      });
    row.append(sum, view, el('p', 'meta', __('Felder (abgewählte werden weder beschrieben noch übergeben):')), fieldsBox);
    box.append(lab, row);
    scope.append(box);
    return { table: t, row, on, view, fieldChecks };
  });

  // ---------- Abschnitte und Umfang ----------
  const secBox = el('fieldset', 'form-section');
  secBox.append(el('legend', undefined, __('Abschnitte')));
  const secChecks = SECTIONS.map(([key, label]) => {
    const lab = el('label', 'check');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = key !== 'changes';
    c.dataset.section = key;
    lab.append(c, el('span', 'field-label', label));
    secBox.append(lab);
    return [key, c] as const;
  });
  const layout = el('select');
  layout.dataset.role = 'handover-layout';
  for (const [v, l] of [['table', __('Daten als Tabelle (kompakt)')], ['sections', __('Daten als Abschnitt je Eintrag')]] as const) {
    const o = el('option', undefined, l);
    o.value = v;
    layout.append(o);
  }
  const limit = el('input');
  limit.type = 'number';
  limit.min = '0';
  limit.max = '2000';
  limit.step = '1';
  limit.dataset.role = 'handover-limit';
  const limitBox = el('label', 'field');
  limitBox.append(el('span', 'field-label', __('Höchstens Einträge je Tabelle')), limit);
  const layoutBox = el('label', 'field');
  layoutBox.append(el('span', 'field-label', __('Darstellung')), layout);
  const grid = el('div', 'form-grid');
  grid.append(layoutBox, limitBox);
  secBox.append(grid);

  const task = textField(__('Auftrag an das Sprachmodell (Platzhalter: {{app}}, {{tabelle}}, {{datum}}, {{anzahl}})'), '', 4, 'handover-task');
  const answer = textField(__('Antwortformat (optional)'), '', 3, 'handover-answer');
  const description = textField(__('Zusätzlicher Kontext (optional)'), '', 2, 'handover-description');

  // ---------- Vorschau ----------
  const preview = el('textarea', 'handover-preview');
  preview.readOnly = true;
  preview.rows = 14;
  preview.dataset.role = 'handover-preview';
  preview.setAttribute('aria-label', __('Vorschau des Handovers'));
  const stats = el('p', 'meta');
  stats.dataset.role = 'handover-stats';

  // ---------- Zustand lesen und setzen ----------
  const current = (): HandoverInput => {
    const chosen = rows.filter((r) => r.on.checked);
    const excluded = rows.flatMap((r) => r.fieldChecks.filter((c) => !c.checked && !c.disabled).map((c) => c.value));
    const n = Number(limit.value);
    return {
      name: nameIn.value.trim() || __('Handover'),
      ...(description.input.value.trim() ? { description: description.input.value.trim() } : {}),
      ...(chosen.length ? { tables: chosen.map((r) => (r.view.value ? { tableId: r.table.id, viewId: r.view.value } : { tableId: r.table.id })) } : {}),
      ...(task.input.value.trim() ? { task: task.input.value.trim() } : {}),
      ...(answer.input.value.trim() ? { answerFormat: answer.input.value.trim() } : {}),
      sections: Object.fromEntries(secChecks.map(([k, c]) => [k, c.checked])),
      limit: Number.isInteger(n) && n >= 0 ? Math.min(n, 2000) : 200,
      layout: layout.value === 'sections' ? 'sections' : 'table',
      ...(excluded.length ? { excludeFieldIds: excluded } : {}),
    };
  };
  const load = (h: HandoverSpec | null) => {
    const tableName = ctx.tableId ? def.tables.find((t) => t.id === ctx.tableId)?.name : undefined;
    nameIn.value = h?.name ?? (tableName ? `${tableName} – Handover` : `${def.app.name} – Handover`);
    description.input.value = h?.description ?? '';
    task.input.value = h?.task ?? HANDOVER_DEFAULT_TASK;
    answer.input.value = h?.answerFormat ?? '';
    for (const [k, c] of secChecks) c.checked = k === 'changes' ? h?.sections?.changes === true : h?.sections?.[k] !== false;
    layout.value = h?.layout ?? 'table';
    limit.value = String(h?.limit ?? 200);
    const excluded = new Set(h?.excludeFieldIds ?? []);
    for (const r of rows) {
      const ref = h ? h.tables?.find((t) => t.tableId === r.table.id) : r.table.id === ctx.tableId ? { tableId: r.table.id, viewId: ctx.viewId ?? undefined } : undefined;
      r.on.checked = !!ref;
      r.view.value = ref?.viewId && viewsOf(r.table.id).some((v) => v.id === ref.viewId) ? ref.viewId : '';
      for (const c of r.fieldChecks) c.checked = c.disabled || !excluded.has(c.value);
    }
    for (const r of rows) r.row.open = r.on.checked && rows.filter((x) => x.on.checked).length === 1;
    del.hidden = !h || !('id' in h) || !h.id;
  };

  const chosenSpec = (): HandoverSpec | null => (pick.value.startsWith(PRESET) ? ctx.presets?.[Number(pick.value.slice(PRESET.length))] : (def.handovers ?? []).find((h) => h.id === pick.value)) ?? null;

  let gen = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const render = async () => {
    const my = ++gen;
    stats.textContent = __('Erzeuge Vorschau …');
    try {
      const r = await api.handover(ctx.appId, current());
      if (my !== gen) return;
      preview.value = r.markdown;
      const n = r.counts.map((c) => (c.included < c.total ? __('{table}: {n} von {total}', { table: c.name, n: c.included, total: c.total }) : `${c.name}: ${c.total}`)).join(' · ');
      stats.textContent = __('≈ {tokens} Token · {chars} Zeichen', { tokens: r.tokens.toLocaleString('de-DE'), chars: r.chars.toLocaleString('de-DE') }) + (n ? ` · ${n}` : '');
      lastFile = r.fileName;
    } catch (e) {
      if (my === gen) stats.textContent = __('Vorschau fehlgeschlagen: {message}', { message: (e as Error)?.message ?? String(e) });
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void render(), 250);
  };
  let lastFile = 'handover.md';

  // ---------- Aktionen ----------
  const copy = button(__('Kopieren'), 'primary', async () => {
    await render();
    try {
      await navigator.clipboard.writeText(preview.value);
      toast(__('Handover kopiert – jetzt in das Sprachmodell einfügen'));
    } catch {
      preview.focus();
      preview.select();
      toast(__('Kopieren nicht erlaubt – der Text ist markiert, bitte selbst kopieren'), 'bad');
    }
  });
  copy.dataset.role = 'handover-copy';
  const save = button(__('Als .md speichern'), 'ghost', async () => {
    await render();
    const how = await deliver({ bytes: new TextEncoder().encode(preview.value), fileName: lastFile, mime: 'text/markdown' });
    if (how !== 'cancelled') toast(__('Gespeichert: {file}', { file: lastFile }));
  });
  save.dataset.role = 'handover-download';

  const publish = async (handovers: HandoverDef[], message: string, selected: string) => {
    const r = await api.saveHandovers(ctx.appId, handovers);
    if (!r.ok) return void toast(r.error.message, 'bad');
    if (handovers.length) def.handovers = handovers;
    else delete def.handovers;
    def.app = { ...def.app, revision: r.value.revision };
    fillPick(selected);
    load(selected ? (def.handovers ?? []).find((h) => h.id === selected) ?? null : null);
    toast(message);
    schedule();
  };
  const store = button(__('Als Vorlage speichern'), 'ghost', async () => {
    const input = current();
    const id = pick.value.startsWith(PRESET) ? '' : pick.value;
    if (id) {
      const r = updateHandover(def, id, input);
      if (!r.ok) return void toast(r.error.message, 'bad');
      await publish(r.value.handovers ?? [], __('Vorlage „{name}“ gespeichert', { name: input.name }), id);
    } else {
      const r = addHandover(def, input);
      if (!r.ok) return void toast(r.error.message, 'bad');
      await publish(r.value.def.handovers ?? [], __('Vorlage „{name}“ angelegt', { name: input.name }), r.value.handoverId);
    }
  }, __('Vorlage in der App-Definition speichern (wird sofort veröffentlicht)'));
  store.dataset.role = 'handover-save';
  const del = button(__('Vorlage löschen'), 'ghost danger', async () => {
    const h = (def.handovers ?? []).find((x) => x.id === pick.value);
    if (!h || !(await confirmBox(__('Vorlage „{name}“ löschen?', { name: h.name }), __('Die Vorlage wird aus der App-Definition entfernt. Frühere Revisionen der App enthalten sie weiterhin.'), __('Löschen')))) return;
    const r = removeHandover(def, h.id);
    if (!r.ok) return void toast(r.error.message, 'bad');
    await publish(r.value.handovers ?? [], __('Vorlage „{name}“ gelöscht', { name: h.name }), '');
  });
  del.dataset.role = 'handover-delete';
  const reply = button(__('Antwort übernehmen …'), 'ghost', () => openHandoverReplyDialog(api, ctx.appId, ctx.onChanged), __('Antwort des Sprachmodells mit Änderungen prüfen und übernehmen'));
  reply.dataset.role = 'handover-reply';

  pick.addEventListener('change', () => {
    load(chosenSpec());
    schedule();
  });
  form.addEventListener('input', (e) => {
    if (e.target !== preview) schedule();
  });
  form.addEventListener('change', (e) => {
    if (e.target !== pick && e.target !== preview) schedule();
  });
  form.addEventListener('submit', (e) => e.preventDefault());

  const top = el('div', 'form-grid');
  top.append(pickBox, nameBox);
  const more = el('details', 'handover-more');
  more.append(el('summary', undefined, __('Abschnitte, Umfang und Kontext')), secBox, description.box);
  const actions = el('div', 'form-actions');
  actions.append(store, del, el('span', 'spacer'), button(__('Schließen'), 'ghost', () => d.close()), reply, save, copy);
  // Lokale KI (ADR-0076): nur wenn eingeschaltet; die Antwort öffnet den Rückweg
  void localAiSendButton(
    api,
    async () => (await render(), preview.value),
    (a) => openHandoverReplyDialog(api, ctx.appId, ctx.onChanged, { text: a.text, model: a.model }),
  ).then((b) => {
    if (b) actions.insertBefore(b, reply);
  });
  form.append(
    el('h2', undefined, __('AI Handover')),
    el('p', 'meta', __('Ein Markdown-Dokument zum Kopieren in ein Sprachmodell (z. B. Claude oder ChatGPT). Es verlässt CUONG OS erst, wenn Sie es kopieren oder speichern – prüfen Sie vorher, welche Daten enthalten sind.')),
    top,
    scope,
    task.box,
    answer.box,
    more,
    el('h3', undefined, __('Vorschau')),
    preview,
    stats,
    actions,
  );
  fillPick(ctx.presets?.length ? `${PRESET}0` : '');
  load(chosenSpec());
  d.showModal();
  void render();
}

/**
 * Rückweg (ADR-0069): Antwort des Sprachmodells einfügen, prüfen und die gewählten Änderungen als Vorschläge speichern
 * oder sofort übernehmen. Jede Änderung läuft als eigener Command (Journal, Rückgängig); der Akteur ist „api:ai-handover“.
 */
export function openHandoverReplyDialog(api: ForgeApi, appId: string, onChanged?: () => Promise<void>, initial?: { text: string; model: string }): void {
  const { d, form } = dialog('handover-reply-dialog');
  form.classList.add('handover');
  const text = el('textarea', 'handover-preview');
  text.rows = 10;
  text.dataset.role = 'handover-reply-text';
  text.setAttribute('aria-label', __('Antwort des Sprachmodells'));
  text.placeholder = __('Antwort hier einfügen – CUONG OS sucht den JSON-Block mit „aenderungen“.');
  const out = el('div', 'proposals');
  out.dataset.role = 'handover-reply-result';
  const verb = { create: __('anlegen'), update: __('ändern'), remove: __('in den Papierkorb legen') };
  let checked: { result: HandoverReplyResult; boxes: Map<number, HTMLInputElement> } | null = null;

  const valuesList = (v: Record<string, unknown> | undefined) => {
    const dl = el('dl', 'proposal-values');
    for (const [k, x] of Object.entries(v ?? {})) dl.append(el('dt', undefined, k), el('dd', undefined, Array.isArray(x) ? x.join(', ') : x === null ? __('– leeren –') : String(x)));
    return dl;
  };
  const card = (i: HandoverReplyItem, box: HTMLInputElement | null) => {
    const c = el('article', `proposal ${i.ok ? 's-pending' : 's-failed'}`);
    c.dataset.index = String(i.index);
    const head = el('p', 'proposal-head');
    const what = i.recordLabel !== undefined ? __('{n}. „{record}“ in „{table}“ {action}', { n: i.index, record: i.recordLabel, table: i.tableName, action: verb[i.action] }) : __('{n}. In „{table}“ {action}', { n: i.index, table: i.tableName, action: verb[i.action] });
    if (box) {
      const lab = el('label', 'check');
      lab.append(box, el('strong', undefined, what));
      head.append(lab);
    } else head.append(el('strong', undefined, what));
    c.append(head);
    if (i.reason) c.append(el('p', 'proposal-reason', __('Begründung: {text}', { text: i.reason })));
    if (i.action !== 'remove') c.append(valuesList(i.given ?? i.values));
    if (i.message) c.append(el('p', i.ok ? 'meta' : 'form-error', i.message));
    return c;
  };

  const check = async () => {
    const r = await api.handoverReply(appId, text.value, 'check');
    if (!r.ok) return void toast(r.error.message, 'bad');
    const boxes = new Map<number, HTMLInputElement>();
    out.replaceChildren();
    for (const p of r.value.problems) out.append(el('p', 'form-error', p.index === null ? p.message : __('{n}. {message}', { n: p.index, message: p.message })));
    const good = r.value.items.filter((i) => i.ok).length;
    out.append(el('p', 'meta', __('{ok} von {total} Änderungen passen zur App.', { ok: good, total: r.value.items.length })));
    for (const i of r.value.items) {
      let box: HTMLInputElement | null = null;
      if (i.ok) {
        box = el('input');
        box.type = 'checkbox';
        box.checked = true;
        box.setAttribute('aria-label', __('Änderung {n} übernehmen', { n: i.index }));
        boxes.set(i.index, box);
      }
      out.append(card(i, box));
    }
    checked = { result: r.value, boxes };
    propose.disabled = apply.disabled = !good;
  };

  const chosen = () => (checked ? [...checked.boxes].filter(([, b]) => b.checked).map(([n]) => n) : []);
  const run = async (mode: 'propose' | 'apply') => {
    const only = chosen();
    if (!only.length) return void toast(__('Bitte mindestens eine Änderung wählen'), 'bad');
    const r = await api.handoverReply(appId, text.value, mode, { only });
    if (!r.ok) return void toast(r.error.message, 'bad');
    const items = r.value.items;
    const failed = items.filter((i) => !i.ok || i.status === 'failed');
    if (mode === 'propose') {
      const n = items.filter((i) => i.proposalId).length;
      toast(n === 1 ? __('1 Vorschlag gespeichert – freigeben unter „Integrationen“') : __('{n} Vorschläge gespeichert – freigeben unter „Integrationen“', { n }));
    } else {
      const done = items.filter((i) => i.status === 'approved' && i.txId);
      const undo = done.length
        ? {
            label: __('Rückgängig'),
            run: async () => {
              for (const i of [...done].reverse()) {
                const u = await api.undo(i.txId!);
                if (!u.ok) return void toast(u.error.message, 'bad');
              }
              toast(__('Rückgängig gemacht'));
              await onChanged?.();
            },
          }
        : undefined;
      if (done.length) await onChanged?.();
      toast(failed.length ? __('{n} Änderungen übernommen, {m} nicht', { n: done.length, m: failed.length }) : done.length === 1 ? __('1 Änderung übernommen') : __('{n} Änderungen übernommen', { n: done.length }), failed.length ? 'bad' : 'ok', undo);
    }
    if (failed.length) {
      out.replaceChildren(el('p', 'meta', __('Nicht übernommen:')), ...failed.map((i) => card(i, null)));
      checked = null;
      propose.disabled = apply.disabled = true;
    } else d.close();
  };

  const checkBtn = button(__('Prüfen'), 'ghost', () => void check());
  checkBtn.dataset.role = 'handover-reply-check';
  const propose = button(__('Als Vorschläge speichern'), 'ghost', () => void run('propose'), __('Erscheinen unter „Integrationen“ zur Freigabe'));
  propose.dataset.role = 'handover-reply-propose';
  const apply = button(__('Ausgewählte übernehmen'), 'primary', () => void run('apply'));
  apply.dataset.role = 'handover-reply-apply';
  propose.disabled = apply.disabled = true;
  text.addEventListener('input', () => {
    checked = null;
    propose.disabled = apply.disabled = true;
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  const actions = el('div', 'form-actions');
  actions.append(checkBtn, el('span', 'spacer'), button(__('Schließen'), 'ghost', () => d.close()), propose, apply);
  form.append(
    el('h2', undefined, __('Antwort übernehmen')),
    el('p', 'meta', __('Fügen Sie die Antwort des Sprachmodells ein. Das Handover braucht dafür den Abschnitt „Änderungen zurückgeben“. CUONG OS prüft jede Änderung gegen die App; übernommen wird nur, was Sie auswählen – jede Änderung lässt sich rückgängig machen.')),
    ...(initial ? [el('p', 'meta', __('Antwort der lokalen KI ({model}):', { model: initial.model }))] : []),
    text,
    out,
    actions,
  );
  d.showModal();
  text.focus();
  if (initial) {
    text.value = initial.text;
    if (/"aenderungen"/.test(initial.text)) void check();
  }
}
