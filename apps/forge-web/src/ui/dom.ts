import { fieldType } from '@forge/field-types';

/** Kleine DOM-Helfer. Text immer über textContent (AGENTS.md Regel 4, Sicherheitskonzept T1). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Webadressen mit denselben Regeln öffnen, die beim Speichern gelten. */
export function webLink(text: string): Node {
  const parsed = fieldType('url').parse(text, { type: 'url' }, { locale: 'de-DE' });
  if (!parsed.ok || typeof parsed.value !== 'string') return document.createTextNode(text);
  const a = el('a', 'web-link', text);
  a.href = parsed.value;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

export function button(label: string, cls: string, onClick: () => unknown, title?: string): HTMLButtonElement {
  const b = el('button', cls, label);
  b.type = 'button';
  if (title) {
    b.title = title;
    b.setAttribute('aria-label', title);
  }
  b.addEventListener('click', () => void onClick());
  return b;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export interface ToastAction {
  label: string;
  run: () => void | Promise<void>;
}

/** Kurzmeldung; optional mit einer Aktion (z. B. „Rückgängig“), dann länger sichtbar. */
export function toast(message: string, kind: 'ok' | 'bad' = 'ok', action?: ToastAction): void {
  let t = document.getElementById('toast');
  if (!t) {
    t = el('div', 'toast');
    t.id = 'toast';
    t.setAttribute('role', 'status');
    document.body.append(t);
  }
  t.replaceChildren(el('span', undefined, message));
  if (action) {
    const b = el('button', 'toast-action', action.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      t!.classList.remove('show');
      void action.run();
    });
    t.append(b);
  }
  t.className = `toast show ${kind}${action ? ' has-action' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t!.classList.remove('show'), action ? 6000 : 2600);
}

/** Idempotenzschlüssel für Commands (app-service): einmal je Bedienvorgang. */
export const newOpId = (): string => globalThis.crypto.randomUUID();

/** Bestätigungsdialog (statt window.confirm: einheitlich gestaltet, barrierearm, testbar). */
export function confirmBox(title: string, text: string, confirmLabel = 'Bestätigen'): Promise<boolean> {
  return new Promise((resolve) => {
    const d = el('dialog', 'sheet');
    const box = el('div', 'form');
    box.append(el('h2', undefined, title), el('p', undefined, text));
    const actions = el('div', 'form-actions');
    const close = (v: boolean) => {
      d.close();
      d.remove();
      resolve(v);
    };
    actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => close(false)), button(confirmLabel, 'danger solid', () => close(true)));
    box.append(actions);
    d.append(box);
    d.addEventListener('cancel', () => close(false));
    document.body.append(d);
    d.showModal();
  });
}
