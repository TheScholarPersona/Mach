/** Kleine Formularbausteine für Studio-Dialoge (nur DOM, keine Daten als HTML). */
import { el } from './dom.ts';

export function input(type: string, value: string): HTMLInputElement {
  const i = el('input');
  i.type = type;
  i.value = value;
  i.autocomplete = 'off';
  return i;
}

let uid = 0;
export function labeled(text: string, control: HTMLElement): HTMLElement {
  const id = `s${++uid}`;
  control.id = id;
  const wrap = el('div', 'field');
  const l = el('label', 'field-label', text);
  l.htmlFor = id;
  wrap.append(l, control);
  return wrap;
}

export function checkbox(text: string, checked: boolean): { root: HTMLElement; box: HTMLInputElement } {
  const id = `s${++uid}`;
  const box = el('input');
  box.type = 'checkbox';
  box.id = id;
  box.checked = checked;
  const l = el('label', 'field-label', text);
  l.htmlFor = id;
  const root = el('div', 'check');
  root.append(box, l);
  return { root, box };
}
