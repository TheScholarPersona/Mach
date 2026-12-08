/**
 * Hinweise aus Automationen (ADR-0071): Glocke in der Kopfzeile mit Zahl der ungelesenen, Liste mit „Öffnen“ und „Alle gelesen“.
 * Neue Hinweise meldet ein kurzer Toast; gelesen wird beim Öffnen eines Eintrags oder über „Alle als gelesen markieren“.
 */
import type { AutomationNotice } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { dialog } from './exchange.ts';
import { withIcon } from './icons.ts';
import { __ } from './i18n.ts';

export interface NoticeTarget {
  appId: string;
  tableId: string;
  recordId?: string;
}

/** Schaltfläche „Hinweise“ für die Kopfzeile; aktualisiert sich über `refresh`. */
export function noticesButton(api: ForgeApi, open: (t: NoticeTarget) => void, appName: (appId: string) => string): { root: HTMLButtonElement; refresh: () => Promise<void> } {
  const b = withIcon(button(__('Hinweise'), 'ghost top-action notices-button', () => openNoticesDialog(api, open, appName, () => refresh())), 'bell');
  b.dataset.role = 'notices';
  const badge = el('span', 'notice-count');
  badge.dataset.role = 'notices-count';
  b.append(badge);
  const refresh = async () => {
    const unread = (await api.automationNotices()).filter((n) => !n.read).length;
    badge.textContent = unread ? String(unread) : '';
    badge.hidden = !unread;
    b.setAttribute('aria-label', unread ? __('Hinweise ({n})', { n: unread }) : __('Hinweise'));
    b.title = unread ? (unread === 1 ? __('1 ungelesener Hinweis') : __('{n} ungelesene Hinweise', { n: unread })) : __('Keine neuen Hinweise');
  };
  void refresh();
  return { root: b, refresh };
}

/** Prüft auf neue ungelesene Hinweise und meldet sie mit einem Toast. `seen` merkt sich bereits gemeldete. */
export async function announceNewNotices(api: ForgeApi, seen: Set<string>, first: boolean): Promise<boolean> {
  const fresh = (await api.automationNotices()).filter((n) => !n.read && !seen.has(n.id));
  for (const n of fresh) seen.add(n.id);
  // Beim Start nicht melden – dafür gibt es die Zahl an der Glocke
  if (first || !fresh.length) return fresh.length > 0;
  const n = fresh[0]!;
  toast(fresh.length === 1 ? __('Hinweis: {text}', { text: n.label ? `${n.message} – „${n.label}“` : n.message }) : __('{n} neue Hinweise', { n: fresh.length }));
  return true;
}

function noticeItem(n: AutomationNotice, appName: string, onOpen: () => void): HTMLElement {
  const li = el('li', `notice-item${n.read ? '' : ' unread'}`);
  li.dataset.role = 'notice';
  li.dataset.noticeId = n.id;
  const when = new Date(n.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  const text = el('div', 'notice-main');
  text.append(el('strong', undefined, n.message), el('span', 'meta', `${when} · ${appName} · ${n.name}${n.label ? ` · „${n.label}“` : ''}`));
  li.append(text);
  if (n.recordId) {
    const b = button(__('Öffnen'), 'ghost small', onOpen);
    b.dataset.role = 'notice-open';
    li.append(b);
  }
  return li;
}

export function openNoticesDialog(api: ForgeApi, open: (t: NoticeTarget) => void, appName: (appId: string) => string, onChanged: () => Promise<void>): void {
  const { d, form } = dialog('notices-dialog');
  const list = el('ul', 'notice-list');
  const render = async () => {
    const all = await api.automationNotices();
    list.replaceChildren();
    if (!all.length) return void list.append(el('li', 'meta', __('Noch keine Hinweise. Automationen mit der Aktion „Hinweis anzeigen“ legen sie hier ab.')));
    for (const n of all) {
      list.append(
        noticeItem(n, appName(n.appId), async () => {
          await api.markNoticesRead([n.id]);
          await onChanged();
          d.close();
          open({ appId: n.appId, tableId: n.tableId, ...(n.recordId ? { recordId: n.recordId } : {}) });
        }),
      );
    }
  };
  const readAll = button(__('Alle als gelesen markieren'), 'ghost', async () => {
    await api.markNoticesRead();
    await onChanged();
    await render();
  });
  readAll.dataset.role = 'notices-read-all';
  const bar = el('div', 'actions');
  bar.append(readAll, button(__('Schließen'), 'primary', () => d.close()));
  form.append(el('h2', undefined, __('Hinweise')), list, bar);
  void render().then(() => d.showModal());
}
