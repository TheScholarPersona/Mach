/** Kleine DOM-Helfer. Text immer über textContent (AGENTS.md Regel 4, Sicherheitskonzept T1). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function button(label: string, cls: string, onClick: () => void | Promise<void>, title?: string): HTMLButtonElement {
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
