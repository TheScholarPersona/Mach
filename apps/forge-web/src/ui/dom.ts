import { fieldType } from '@forge/field-types';
import { __ } from './i18n.ts';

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

/** Kurzmeldung; optional mit einer Aktion (z. B. „Rückgängig“), dann länger sichtbar. `lift`: Abstand vom unteren Rand in Pixeln. */
export function toast(message: string, kind: 'ok' | 'bad' = 'ok', action?: ToastAction, lift = 0): void {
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
  t.style.setProperty('--lift', `${lift}px`);
  t.className = `toast show ${kind}${action ? ' has-action' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t!.classList.remove('show'), action ? 6000 : 2600);
}

/**
 * Datum oder Uhrzeit sofort übernehmen, aber erst, wenn die Eingabe fertig ist. Solche Felder melden schon die erste getippte Ziffer als
 * Änderung, im aufgeklappten Kalender jede Pfeiltaste. `take` läuft mit der Eingabetaste, beim Verlassen (`left`) und nach einer Pause.
 * `waitForEnter`: Beim Tippen zählt die Pause nicht, weil das Feld nach dem Übernehmen ersetzt wird.
 */
export function onSettled(input: HTMLInputElement, take: (left: boolean) => void, waitForEnter = false): void {
  let pause: ReturnType<typeof setTimeout> | undefined;
  let typed = false;
  const now = (left: boolean) => {
    clearTimeout(pause);
    take(left);
  };
  input.addEventListener('keydown', (e) => {
    typed = !e.altKey && /^(\d|ArrowUp|ArrowDown|Backspace|Delete)$/.test(e.key);
    if (e.key === 'Enter') now(false);
  });
  input.addEventListener('pointerdown', () => (typed = false));
  input.addEventListener('change', () => {
    clearTimeout(pause);
    if (!typed || !waitForEnter) pause = setTimeout(now, 900, false);
  });
  input.addEventListener('blur', () => now(true));
}

/** Idempotenzschlüssel für Commands (app-service): einmal je Bedienvorgang. */
export const newOpId = (): string => {
  const c = globalThis.crypto;
  if (c.randomUUID) return c.randomUUID();
  // Ohne sicheren Kontext (Anwendungsserver über http im eigenen Netz) gibt es randomUUID nicht
  const h = [...c.getRandomValues(new Uint8Array(16))].map((b, i) => (i === 6 ? (b & 0x0f) | 0x40 : i === 8 ? (b & 0x3f) | 0x80 : b).toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** Bestätigungsdialog (statt window.confirm: einheitlich gestaltet, barrierearm, testbar). */
export function confirmBox(title: string, text: string, confirmLabel = __('Bestätigen')): Promise<boolean> {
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
    actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => close(false)), button(confirmLabel, 'danger solid', () => close(true)));
    box.append(actions);
    d.append(box);
    d.addEventListener('cancel', () => close(false));
    document.body.append(d);
    d.showModal();
  });
}

/** Kurzer Texteingabe-Dialog (z. B. Name einer Datenbank); null = abgebrochen. */
export function askText(title: string, text: string, label: string, initial = '', confirmLabel = 'OK'): Promise<string | null> {
  return new Promise((resolve) => {
    const d = el('dialog', 'sheet');
    const form = el('form', 'form');
    form.noValidate = true;
    const field = el('label', 'field');
    const input = el('input');
    input.type = 'text';
    input.value = initial;
    input.maxLength = 60;
    input.setAttribute('aria-label', label);
    field.append(el('span', 'field-label', label), input);
    form.append(el('h2', undefined, title), el('p', undefined, text), field);
    const actions = el('div', 'form-actions');
    const close = (v: string | null) => {
      d.close();
      d.remove();
      resolve(v);
    };
    const ok = el('button', 'primary', confirmLabel);
    ok.type = 'submit';
    actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => close(null)), ok);
    form.append(actions);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (input.value.trim()) close(input.value.trim());
      else input.focus();
    });
    d.append(form);
    d.addEventListener('cancel', () => close(null));
    document.body.append(d);
    d.showModal();
    input.select();
  });
}
