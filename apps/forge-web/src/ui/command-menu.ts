/**
 * Befehlsmenü (ADR-0084): Cmd/Strg+K oder Lupe in der Kopfzeile. Findet Orte, Apps, Tabellen, Dashboards, Befehle und
 * Einträge (Volltextsuche über alle Apps); „+ Titel“ legt einen Eintrag schnell an. Rangfolge und Erkennung sind rein und
 * liegen in @forge/app-service (command-menu.ts). Texte nur über textContent.
 */
import { parseQuickCreate, rankCommands, rankQuickTargets, rememberCommand, type CommandItem, type CommandTarget, type FavoriteView } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';
import { icon } from './icons.ts';
import type { NexusTarget } from './nexus.ts';
import { favoriteTarget } from './favorites.ts';

/** Ort oder Befehl, den die Hülle beisteuert. */
export interface MenuCommand {
  id: string;
  label: string;
  group: 'place' | 'command';
  keywords?: string[];
  run: () => unknown;
}

export interface CommandMenuContext {
  api: ForgeApi;
  commands: MenuCommand[];
  open: (t: NexusTarget) => void;
}

type Entry = CommandItem & { run: () => unknown };

const RECENT_KEY = 'cuong-os.command-menu.recent';
const QUICK_KEY = 'cuong-os.command-menu.quick';

function load(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function save(key: string, ids: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    /* privater Modus: dann ohne „zuletzt benutzt“ */
  }
}

let openNow: HTMLDialogElement | null = null;

/** Öffnet das Menü (ein zweiter Aufruf bei offenem Menü schließt es). */
export async function openCommandMenu(ctx: CommandMenuContext, initialText = ''): Promise<void> {
  if (openNow) {
    openNow.close();
    return;
  }
  const [targets, favorites]: [CommandTarget[], FavoriteView[]] = await Promise.all([ctx.api.commandTargets(), ctx.api.favorites()]);
  const entries: Entry[] = ctx.commands.map((c) => ({ id: c.id, label: c.label, group: c.group, ...(c.keywords ? { keywords: c.keywords } : {}), run: c.run }));
  // Favoriten (ADR-0085) zuerst
  entries.unshift(...favorites.map((f): Entry => ({ id: `fav:${f.key}`, label: f.label, group: 'favorite', hint: `★ ${f.detail}`, keywords: [__('Favorit')], run: () => ctx.open(favoriteTarget(f)) })));
  const newTable = new Map<string, string>();
  const quickTargets: { id: string; label: string; hint: string; appId: string; tableId: string; quick: boolean }[] = [];
  for (const a of targets) {
    entries.push({ id: `app:${a.appId}`, label: a.name, group: 'app', hint: __('App'), run: () => ctx.open({ appId: a.appId }) });
    for (const t of a.tables) {
      entries.push({ id: `table:${a.appId}:${t.tableId}`, label: t.name, group: 'table', hint: a.name, run: () => ctx.open({ appId: a.appId, tableId: t.tableId }) });
      entries.push({ id: `new:${a.appId}:${t.tableId}`, label: __('Neu in {table}', { table: t.name }), group: 'new', hint: a.name, keywords: [__('neu'), __('anlegen')], run: () => ctx.open({ appId: a.appId, tableId: t.tableId, create: {} }) });
      newTable.set(`new:${a.appId}:${t.tableId}`, t.name);
      quickTargets.push({ id: `table:${a.appId}:${t.tableId}`, label: t.name, hint: a.name, appId: a.appId, tableId: t.tableId, quick: t.quick });
    }
    for (const d of a.dashboards) entries.push({ id: `dashboard:${a.appId}:${d.id}`, label: d.name, group: 'dashboard', hint: a.name, run: () => ctx.open({ appId: a.appId, dashboardId: d.id }) });
  }

  const d = el('dialog', 'sheet command-menu');
  d.dataset.role = 'command-menu';
  d.setAttribute('aria-label', __('Befehlsmenü'));
  const box = el('div', 'command-box');
  const row = el('div', 'command-input');
  const input = el('input');
  input.type = 'search';
  input.value = initialText;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = __('Suchen, öffnen, ausführen … „+ Titel“ legt an');
  input.setAttribute('aria-label', __('Befehl oder Suchbegriff'));
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-autocomplete', 'list');
  const list = el('ul', 'command-list');
  list.id = 'command-menu-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', __('Treffer'));
  input.setAttribute('aria-controls', list.id);
  row.append(icon('search'), input);
  const foot = el('p', 'command-foot meta', __('↑↓ wählen · Enter ausführen · Esc schließen · „+ Titel“ oder „+ Tabelle: Titel“ legt einen Eintrag an'));
  box.append(row, list, foot);
  d.append(box);

  let shown: Entry[] = [];
  let active = 0;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const close = () => {
    clearTimeout(timer);
    d.close();
  };
  d.addEventListener('close', () => {
    d.remove();
    if (openNow === d) openNow = null;
  });
  // Klick auf den Hintergrund schließt
  d.addEventListener('click', (e) => {
    if (e.target === d) close();
  });

  const run = async (e: Entry | undefined) => {
    if (!e) return;
    const quick = e.id.startsWith('quick:');
    const key = quick ? QUICK_KEY : RECENT_KEY;
    save(key, rememberCommand(load(key), quick ? e.id.slice('quick:'.length) : e.id));
    close();
    await e.run();
  };

  const paint = () => {
    list.replaceChildren(
      ...shown.map((e, i) => {
        const li = el('li', `command-item g-${e.group}${i === active ? ' active' : ''}`);
        li.id = `command-item-${i}`;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', String(i === active));
        li.dataset.commandId = e.id;
        li.append(el('span', 'command-label', e.label));
        if (e.hint) li.append(el('span', 'command-hint', e.hint));
        li.addEventListener('mousedown', (ev) => ev.preventDefault()); // Fokus bleibt im Eingabefeld
        li.addEventListener('click', () => void run(e));
        return li;
      }),
    );
    if (!shown.length) list.append(el('li', 'command-empty meta', __('Keine Treffer.')));
    if (shown[active]) {
      input.setAttribute('aria-activedescendant', `command-item-${active}`);
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };

  const update = () => {
    const text = input.value;
    const quick = parseQuickCreate(text);
    active = 0;
    clearTimeout(timer);
    const my = ++seq;
    if (quick) {
      const order = rankQuickTargets(quickTargets, quick.target, load(QUICK_KEY));
      shown = order.map((t) => ({
        id: `quick:${t.id}`,
        group: 'new' as const,
        label: quick.title ? (t.quick ? __('„{title}“ in {table} anlegen', { title: quick.title, table: t.label }) : __('„{title}“ in {table} – im Formular', { title: quick.title, table: t.label })) : __('Neu in {table}', { table: t.label }),
        hint: t.hint,
        run: async () => {
          if (!quick.title || !t.quick) return ctx.open({ appId: t.appId, tableId: t.tableId, create: quick.title ? { title: quick.title } : {} });
          const r = await ctx.api.quickCreate(t.appId, t.tableId, quick.title);
          if (!r.ok) {
            if (r.error.code === 'quick.needs_form') return ctx.open({ appId: t.appId, tableId: t.tableId, create: { title: quick.title } });
            return toast(r.error.message, 'bad');
          }
          toast(__('„{title}“ in {table} angelegt', { title: quick.title, table: t.label }), 'ok', {
            label: __('Öffnen'),
            run: () => ctx.open({ appId: t.appId, tableId: t.tableId, recordId: r.value.recordId }),
          });
        },
      }));
      return paint();
    }
    shown = rankCommands(entries, text, load(RECENT_KEY), 30) as Entry[];
    paint();
    // Einträge aus allen Apps (Volltextsuche), kurz verzögert
    if (text.trim().length < 2) return;
    timer = setTimeout(async () => {
      const hits = await ctx.api.searchAll(text.trim(), 5).catch(() => []);
      if (my !== seq || !d.open) return;
      const appName = new Map(targets.map((a) => [a.appId, a.name] as const));
      const tableName = new Map(targets.flatMap((a) => a.tables.map((t) => [t.tableId, t.name] as const)));
      const records: Entry[] = hits.map((h) => ({
        id: `record:${h.appId}:${h.tableId}:${h.recordId}`,
        label: (h.title || __('(ohne Titel)')).replace(/[^\P{Cc}\n]/gu, ''),
        group: 'place',
        hint: `${tableName.get(h.tableId) ?? ''} · ${appName.get(h.appId) ?? ''}`,
        run: () => ctx.open({ appId: h.appId, tableId: h.tableId, recordId: h.recordId }),
      }));
      const keep = shown[active]?.id;
      shown = [...shown.slice(0, 8), ...records, ...shown.slice(8)];
      active = Math.max(0, shown.findIndex((e) => e.id === keep));
      paint();
    }, 150);
  };

  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
      paint();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void run(shown[active]);
    } else if (e.key === 'Tab' && shown[active]?.id.startsWith('new:')) {
      // Tab auf „Neu in …“: Schnellanlage für diese Tabelle vorbereiten
      e.preventDefault();
      input.value = `+ ${newTable.get(shown[active]!.id) ?? ''}: `;
      update();
    }
  });

  document.body.append(d);
  openNow = d;
  d.showModal();
  update();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

/** Lupe für die Kopfzeile (auf dem iPhone gibt es kein Cmd+K). */
export function commandMenuButton(ctx: () => CommandMenuContext): HTMLButtonElement {
  const b = button('', 'ghost top-action command-open', () => openCommandMenu(ctx()), __('Befehlsmenü öffnen (⌘K / Strg+K)'));
  b.replaceChildren(icon('search'), el('span', 'command-open-label', __('Suchen')), el('kbd', 'command-kbd', /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Strg+K'));
  b.dataset.role = 'command-open';
  return b;
}

/** Cmd/Strg+K überall – auch in Eingabefeldern, wie in anderen Programmen üblich. */
export function installCommandShortcut(ctx: () => CommandMenuContext): void {
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      // Andere modale Dialoge (Formulare) nicht überdecken – dort bleibt Cmd+K wirkungslos
      if (!openNow && document.querySelector('dialog[open]')) return;
      e.preventDefault();
      void openCommandMenu(ctx());
    }
  });
}
