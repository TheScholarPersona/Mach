/**
 * Lokale KI (ADR-0076): Einstellungen unter „Integrationen“ und Senden aus dem AI Handover an LM Studio, Ollama oder einen
 * anderen Server mit OpenAI-kompatibler Schnittstelle. Der Aufruf läuft im Worker über den HTTP-Port (Netz-Freigaben, CSP).
 */
import type { LocalAiAnswer } from '@forge/app-service';
import type { Result } from '@forge/foundation';
import type { ForgeApi } from '../worker/protocol.ts';
import { el, toast } from './dom.ts';
import { __ } from './i18n.ts';

/** Abschnitt „Lokale KI“ für die Seite „Integrationen“. */
export async function renderLocalAiPanel(panel: HTMLElement, api: ForgeApi): Promise<void> {
  const s = await api.localAiSettings();
  panel.replaceChildren(
    el('h2', undefined, __('Lokale KI (LM Studio, Ollama)')),
    el('p', 'muted', __('Sendet ein AI Handover auf Knopfdruck an ein Sprachmodell auf diesem Rechner und übernimmt die Antwort im Rückweg. Es verlassen keine Daten den Rechner.')),
    el('p', 'muted', __('LM Studio: Modell laden, unter „Developer“ den Server starten und „Enable CORS“ einschalten. Ollama: Adresse http://localhost:11434, Zugriff mit OLLAMA_ORIGINS=* erlauben.')),
  );
  const form = el('form', 'rest-form');
  const url = Object.assign(el('input'), { type: 'text', value: s.url });
  url.setAttribute('aria-label', __('Adresse der lokalen KI'));
  const model = Object.assign(el('input'), { type: 'text', value: s.model, placeholder: __('leer = geladenes Modell') });
  model.setAttribute('aria-label', __('Modell'));
  const list = el('datalist');
  list.id = 'local-ai-models';
  model.setAttribute('list', list.id);
  const enabled = Object.assign(el('input'), { type: 'checkbox', checked: s.enabled });
  enabled.setAttribute('aria-label', __('Lokale KI eingeschaltet'));
  const labeled = (label: string, input: HTMLElement) => {
    const w = el('label', 'field');
    w.append(el('span', 'field-label', label), input);
    return w;
  };
  const grid = el('div', 'form-grid');
  grid.append(labeled(__('Adresse der lokalen KI'), url), labeled(__('Modell'), model), list);
  const on = el('label', 'check');
  on.append(enabled, el('span', 'field-label', __('Eingeschaltet (im AI Handover „An lokale KI senden“ zeigen)')));
  const status = el('p', 'meta');
  status.dataset.role = 'local-ai-status';
  status.setAttribute('aria-live', 'polite');

  const test = el('button', 'ghost', __('Verbindung testen'));
  test.type = 'button';
  test.dataset.role = 'local-ai-test';
  test.addEventListener('click', async () => {
    status.textContent = __('Frage Modelle ab …');
    const r = await api.localAiModels(url.value.trim());
    if (!r.ok) {
      status.textContent = r.error.message;
      status.className = 'form-error';
      return;
    }
    status.className = 'meta';
    list.replaceChildren(...r.value.map((m) => Object.assign(el('option'), { value: m })));
    status.textContent = r.value.length ? __('Verbunden – Modelle: {list}', { list: r.value.join(', ') }) : __('Verbunden, aber kein Modell geladen');
  });
  const save = el('button', 'primary', __('Speichern'));
  save.type = 'submit';
  save.dataset.role = 'local-ai-save';
  const actions = el('div', 'form-actions');
  actions.append(test, save);
  form.append(grid, on, actions, status);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await api.setLocalAiSettings({ url: url.value.trim(), model: model.value.trim(), enabled: enabled.checked });
    if (!r.ok) return void toast(r.error.message, 'bad');
    url.value = r.value.url;
    toast(r.value.enabled ? __('Lokale KI gespeichert') : __('Lokale KI ausgeschaltet'));
  });
  panel.append(form);
}

/**
 * Knopf „An lokale KI senden“ für den Handover-Dialog. `text` liefert das aktuelle Handover, `onAnswer` erhält die Antwort.
 * Null, wenn die lokale KI ausgeschaltet ist.
 */
export async function localAiSendButton(api: ForgeApi, text: () => Promise<string>, onAnswer: (a: LocalAiAnswer) => void): Promise<HTMLButtonElement | null> {
  const s = await api.localAiSettings();
  if (!s.enabled) return null;
  const b = el('button', 'ghost', __('An lokale KI senden'));
  b.type = 'button';
  b.dataset.role = 'handover-ai-send';
  b.title = s.model ? __('Sendet das Handover an {model} unter {url}', { model: s.model, url: s.url }) : __('Sendet das Handover an das geladene Modell unter {url}', { url: s.url });
  b.addEventListener('click', async () => {
    const label = b.textContent;
    b.disabled = true;
    const started = Date.now();
    const tick = () => (b.textContent = __('Lokale KI antwortet … {s} s', { s: Math.round((Date.now() - started) / 1000) }));
    tick();
    const timer = setInterval(tick, 1000);
    let r: Result<LocalAiAnswer>;
    try {
      r = await api.localAiChat(await text());
    } finally {
      clearInterval(timer);
      b.disabled = false;
      b.textContent = label;
    }
    if (!r.ok) return void toast(r.error.message, 'bad');
    if (r.value.truncated) toast(__('Die Antwort wurde wegen der Längengrenze abgeschnitten – in LM Studio die Kontextlänge erhöhen'), 'bad');
    onAnswer(r.value);
  });
  return b;
}
