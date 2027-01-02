/**
 * Hinweise aus Automationen (ADR-0071): Glocke in der Kopfzeile mit Zahl der ungelesenen, Liste mit „Öffnen“ und „Alle gelesen“.
 * Neue Hinweise meldet ein kurzer Toast; gelesen wird beim Öffnen eines Eintrags oder über „Alle als gelesen markieren“.
 * Freigaben (ADR-0093): Läufe, die auf Bestätigung warten, stehen oben mit „Freigeben“ und „Verwerfen“ und zählen an der Glocke mit.
 */
import type { AutomationApproval, AutomationNotice } from '@forge/app-service';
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

/** Schaltfläche „Hinweise“ für die Kopfzeile; aktualisiert sich über `refresh`, `show` öffnet die Liste. `setup`: Mitteilungen einstellen (Server-Betrieb). */
export function noticesButton(api: ForgeApi, open: (t: NoticeTarget) => void, appName: (appId: string) => string, setup?: () => void): { root: HTMLButtonElement; refresh: () => Promise<void>; show: () => void } {
  const show = () => openNoticesDialog(api, open, appName, () => refresh(), setup);
  const b = withIcon(button(__('Hinweise'), 'ghost top-action notices-button', show), 'bell');
  b.dataset.role = 'notices';
  const badge = el('span', 'notice-count');
  badge.dataset.role = 'notices-count';
  b.append(badge);
  const refresh = async () => {
    const unread = (await api.automationNotices()).filter((n) => !n.read).length;
    const waiting = (await api.automationApprovals()).length;
    const total = unread + waiting;
    badge.textContent = total ? String(total) : '';
    badge.hidden = !total;
    b.setAttribute('aria-label', total ? __('Hinweise ({n})', { n: total }) : __('Hinweise'));
    const parts = [unread ? (unread === 1 ? __('1 ungelesener Hinweis') : __('{n} ungelesene Hinweise', { n: unread })) : '', waiting ? (waiting === 1 ? __('1 Lauf wartet auf Freigabe') : __('{n} Läufe warten auf Freigabe', { n: waiting })) : ''].filter(Boolean);
    b.title = parts.length ? parts.join(' · ') : __('Keine neuen Hinweise');
  };
  void refresh();
  return { root: b, refresh, show };
}

/** Prüft auf neue ungelesene Hinweise und meldet sie mit einem Toast. `seen` merkt sich bereits gemeldete. */
export async function announceNewNotices(api: ForgeApi, seen: Set<string>, first: boolean): Promise<boolean> {
  const approvals = await api.automationApprovals();
  const freshApprovals = approvals.filter((x) => !seen.has(x.id));
  for (const x of freshApprovals) seen.add(x.id);
  const fresh = (await api.automationNotices()).filter((n) => !n.read && !seen.has(n.id));
  for (const n of fresh) seen.add(n.id);
  // Beim Start nicht melden – dafür gibt es die Zahl an der Glocke
  if (first) return fresh.length > 0 || freshApprovals.length > 0;
  if (freshApprovals.length) toast(freshApprovals.length === 1 ? __('„{name}“ wartet auf Freigabe', { name: freshApprovals[0]!.name }) : __('{n} Läufe warten auf Freigabe', { n: freshApprovals.length }));
  if (!fresh.length) return freshApprovals.length > 0;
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

function approvalItem(x: AutomationApproval, appName: string, act: (approve: boolean) => Promise<void>): HTMLElement {
  const li = el('li', 'notice-item unread approval-item');
  li.dataset.role = 'approval';
  li.dataset.approvalId = x.id;
  const when = new Date(x.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  const what = x.label ? __('„{label}“', { label: x.label }) : x.recordIds.length === 1 ? __('1 Eintrag') : __('{n} Einträge', { n: x.recordIds.length });
  const text = el('div', 'notice-main');
  text.append(el('strong', undefined, __('„{name}“ wartet auf Freigabe', { name: x.name })), el('span', 'meta', `${when} · ${appName} · ${what}`));
  const yes = button(__('Freigeben'), 'primary small', () => act(true));
  yes.dataset.role = 'approval-approve';
  const no = button(__('Verwerfen'), 'ghost small', () => act(false));
  no.dataset.role = 'approval-reject';
  li.append(text, yes, no);
  return li;
}

export function openNoticesDialog(api: ForgeApi, open: (t: NoticeTarget) => void, appName: (appId: string) => string, onChanged: () => Promise<void>, setup?: () => void): void {
  const { d, form } = dialog('notices-dialog');
  const list = el('ul', 'notice-list');
  const waitingBox = el('section', 'approvals');
  waitingBox.dataset.role = 'approvals';
  const render = async () => {
    const approvals = await api.automationApprovals();
    waitingBox.replaceChildren();
    if (approvals.length) {
      const ul = el('ul', 'notice-list');
      for (const x of approvals) {
        ul.append(
          approvalItem(x, appName(x.appId), async (approve) => {
            const r = approve ? await api.approveAutomation(x.id) : await api.rejectAutomation(x.id);
            if (!r.ok) toast(r.error.message, 'bad');
            else toast(`${x.name}: ${r.value.message}`, r.value.ok ? 'ok' : 'bad');
            await onChanged();
            await render();
          }),
        );
      }
      waitingBox.append(el('h3', undefined, __('Warten auf Freigabe')), ul, el('p', 'meta', __('„Freigeben“ führt die Automation mit den aktuellen Werten aus; Einträge, auf die die Bedingung nicht mehr zutrifft, entfallen.')));
    }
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
  if (setup) {
    const b = button(__('Mitteilungen einstellen'), 'ghost', () => {
      d.close();
      setup();
    });
    b.dataset.role = 'notices-setup';
    bar.append(b);
  }
  bar.append(readAll, button(__('Schließen'), 'primary', () => d.close()));
  form.append(el('h2', undefined, __('Hinweise')), waitingBox, list, bar);
  void render().then(() => d.showModal());
}
