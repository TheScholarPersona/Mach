/**
 * KI-Entwurf für App-Definitionen (ADR-0078): Dialog „Neue App mit KI“ (Nexus) und „Mit KI ergänzen“ (Studio).
 * Zwei Wege: direkt mit der lokalen KI (Korrekturschleife automatisch) oder Auftrag kopieren und die Antwort einer
 * beliebigen KI einfügen. Umgesetzt und geprüft wird im Kern (studio-core); hier wird nur angezeigt und bestätigt.
 * Texte der KI werden nie als HTML eingefügt, nur als Text.
 */
import { ok, type Result } from '@forge/foundation';
import type { AppDefinition } from '@forge/definition';
import { aiCorrectionPrompt, aiDraftPrompt, buildFromAiText, pickAiExample, runAiDraft, type AiDraftBuild, type AiDraftItem, type AiDraftItemKind, type AiDraftProblem } from '@forge/studio-core';
import type { ForgeApi } from '../worker/protocol.ts';
import { builtinTemplates } from '../templates/index.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';

export interface AiDraftDialogOptions {
  api: ForgeApi;
  /** Studio: bestehende App (aktueller Entwurf) – es wird nur ergänzt. */
  base?: AppDefinition;
  /** Übernimmt die fertige Definition; true schließt den Dialog. `studio` = danach im Studio öffnen (nur neue App). */
  onAccept: (definition: AppDefinition, studio: boolean) => Promise<boolean>;
}

const KIND_LABEL: Record<AiDraftItemKind, string> = {
  table: __('Tabellen'),
  field: __('Felder'),
  relation: __('Verknüpfungen'),
  view: __('Ansichten'),
  automation: __('Automationen'),
  dashboard: __('Dashboards'),
};

async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(__('{what} kopiert – in einen KI-Chat einfügen', { what }));
  } catch {
    toast(__('Kopieren nicht möglich – Text bitte markieren und kopieren'), 'bad');
  }
}

export async function openAiDraftDialog(opts: AiDraftDialogOptions): Promise<void> {
  const { api, base } = opts;
  const ai = await api.localAiSettings();
  const takenKeys = new Set((await api.listApps()).map((a) => a.key));
  const d = el('dialog', 'sheet ai-draft');
  d.dataset.role = 'ai-draft-dialog';
  document.body.append(d);
  d.addEventListener('close', () => d.remove());

  const form = el('form', 'form');
  form.addEventListener('submit', (e) => e.preventDefault());
  form.append(
    el('h2', undefined, base ? __('Mit KI ergänzen') : __('Neue App mit KI')),
    el('p', 'meta', base ? __('Beschreiben Sie, was dazukommen soll. Die KI erhält die Struktur dieser App, aber keine Daten. Vorhandenes bleibt unverändert; nichts wird gelöscht.') : __('Beschreiben Sie die App in eigenen Worten. Die KI liefert einen Entwurf; CUONG OS prüft ihn und zeigt vorher, was entsteht. Es werden keine Daten gesendet.')),
  );
  const desc = el('textarea', 'handover-preview');
  desc.rows = 5;
  desc.dataset.role = 'ai-draft-description';
  desc.placeholder = base ? __('z. B. Eine Tabelle „Ansprechpartner“ mit Verknüpfung zu Kunden und ein Feld Kündigungsfrist in Tagen') : __('z. B. Verträge mit Kunden verwalten: Status, Laufzeit, Betrag; 30 Tage vor Ende erinnern; Übersicht der Summen');
  desc.setAttribute('aria-label', __('Beschreibung'));
  form.append(desc);

  const status = el('p', 'meta');
  status.dataset.role = 'ai-draft-status';
  status.setAttribute('aria-live', 'polite');
  const preview = el('section', 'ai-draft-preview');
  preview.dataset.role = 'ai-draft-preview';

  let build: AiDraftBuild | null = null;
  let original = '';
  let lastAnswer = '';
  const promptInput = () => {
    const description = desc.value.trim();
    const example = base ? undefined : pickAiExample(description, builtinTemplates().map((t) => ({ name: t.template.name, description: t.template.description, definition: t.definition })));
    return { description, ...(base ? { base } : {}), ...(example ? { example } : {}) };
  };
  const needDescription = (): boolean => {
    if (desc.value.trim()) return true;
    toast(__('Bitte zuerst beschreiben, was entstehen soll'), 'bad');
    desc.focus();
    return false;
  };

  // Weg 1: lokale KI
  const actions = el('div', 'form-actions');
  const local = el('button', ai.enabled ? 'primary' : 'ghost', __('Mit lokaler KI entwerfen'));
  local.type = 'button';
  local.dataset.role = 'ai-draft-local';
  if (!ai.enabled) {
    local.disabled = true;
    local.title = __('Lokale KI unter „Integrationen“ einrichten und einschalten');
  }
  local.addEventListener('click', async () => {
    if (!needDescription()) return;
    local.disabled = true;
    const started = Date.now();
    let round = 1;
    const tick = () => (status.textContent = __('Lokale KI entwirft … Runde {round}, {s} s', { round, s: Math.round((Date.now() - started) / 1000) }));
    tick();
    const timer = setInterval(tick, 1000);
    try {
      const input = promptInput();
      original = aiDraftPrompt(input);
      const run = await runAiDraft({
        ...input,
        takenKeys,
        nowIso: () => new Date().toISOString(),
        onRound: (n) => {
          round = n;
          tick();
        },
        chat: async (p): Promise<Result<string>> => {
          const r = await api.localAiChat(p);
          if (!r.ok) return r;
          if (r.value.truncated) toast(__('Die Antwort wurde wegen der Längengrenze abgeschnitten – in LM Studio die Kontextlänge erhöhen'), 'bad');
          return ok(r.value.text);
        },
      });
      lastAnswer = run.answer;
      answer.value = run.answer;
      if (!run.build) {
        status.textContent = run.error ?? __('Kein Entwurf erhalten');
        preview.replaceChildren();
        return;
      }
      status.textContent = run.rounds === 1 ? __('Entwurf nach {s} s', { s: Math.round((Date.now() - started) / 1000) }) : __('Entwurf nach {rounds} Runden, {s} s', { rounds: run.rounds, s: Math.round((Date.now() - started) / 1000) });
      show(run.build);
    } finally {
      clearInterval(timer);
      local.disabled = !ai.enabled;
    }
  });

  // Weg 2: Auftrag kopieren, Antwort einfügen
  const copyBtn = button(__('Auftrag kopieren'), 'ghost', async () => {
    if (!needDescription()) return;
    original = aiDraftPrompt(promptInput());
    await copy(original, __('Auftrag'));
  });
  copyBtn.dataset.role = 'ai-draft-copy';
  actions.append(local, copyBtn);
  form.append(actions);

  const paste = el('details', 'ai-draft-paste');
  paste.append(el('summary', undefined, __('Antwort einer KI einfügen')));
  const answer = el('textarea', 'handover-preview');
  answer.rows = 6;
  answer.dataset.role = 'ai-draft-answer';
  answer.setAttribute('aria-label', __('Antwort der KI'));
  const check = button(__('Prüfen'), 'ghost', () => {
    if (!answer.value.trim()) return void answer.focus();
    if (!original && desc.value.trim()) original = aiDraftPrompt(promptInput());
    lastAnswer = answer.value;
    const r = buildFromAiText(answer.value, { ...(base ? { base } : {}), takenKeys, nowIso: () => new Date().toISOString() });
    if (!r.ok) {
      status.textContent = r.error.message;
      build = null;
      preview.replaceChildren();
      return void syncButtons();
    }
    status.textContent = __('Entwurf geprüft');
    show(r.value);
  });
  check.dataset.role = 'ai-draft-check';
  paste.append(answer, check);
  if (!ai.enabled) paste.open = true;
  form.append(paste, status, preview);

  // Übernehmen
  const footer = el('div', 'form-actions');
  const apply = el('button', 'primary', base ? __('Als Entwurf übernehmen') : __('App anlegen'));
  apply.type = 'button';
  apply.dataset.role = 'ai-draft-apply';
  const applyStudio = el('button', 'ghost', __('Anlegen und im Studio öffnen'));
  applyStudio.type = 'button';
  applyStudio.dataset.role = 'ai-draft-apply-studio';
  const riskBoxes: HTMLInputElement[] = [];
  const syncButtons = () => {
    const ready = !!build && !build.errors.length && build.items.some((i) => !i.existing) && riskBoxes.every((b) => b.checked);
    apply.disabled = !ready;
    applyStudio.disabled = !ready;
  };
  const accept = async (studio: boolean) => {
    if (!build) return;
    apply.disabled = applyStudio.disabled = true;
    try {
      if (await opts.onAccept(build.definition, studio)) d.close();
    } finally {
      syncButtons();
    }
  };
  apply.addEventListener('click', () => void accept(false));
  applyStudio.addEventListener('click', () => void accept(true));
  footer.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => d.close()), ...(base ? [] : [applyStudio]), apply);
  form.append(footer);

  function problemList(title: string, list: readonly AiDraftProblem[], cls: string, role: string): HTMLElement {
    const box = el('div', `notice ${cls}`);
    box.dataset.role = role;
    box.append(el('strong', undefined, title));
    const ul = el('ul');
    for (const p of list.slice(0, 20)) ul.append(el('li', undefined, p.path ? `${p.path}: ${p.message}` : p.message));
    if (list.length > 20) ul.append(el('li', undefined, __('… und {n} weitere', { n: list.length - 20 })));
    box.append(ul);
    return box;
  }

  function show(b: AiDraftBuild): void {
    build = b;
    riskBoxes.length = 0;
    const out: Node[] = [];
    const fresh = b.items.filter((i) => !i.existing);
    out.push(el('h3', undefined, base ? __('Was dazukommt') : __('Vorschau: „{name}“', { name: b.definition.app.name })));
    if (!fresh.length) out.push(el('p', 'meta', __('Der Entwurf enthält nichts Neues.')));
    const groups = new Map<AiDraftItemKind, AiDraftItem[]>();
    for (const i of fresh) groups.set(i.kind, [...(groups.get(i.kind) ?? []), i]);
    for (const [kind, items] of groups) {
      const sec = el('div', 'ai-draft-group');
      sec.dataset.kind = kind;
      sec.append(el('h4', undefined, `${KIND_LABEL[kind]} (${items.length})`));
      const ul = el('ul');
      for (const i of items) {
        const li = el('li');
        li.append(el('strong', undefined, i.name));
        if (i.detail) li.append(document.createTextNode(` · ${i.detail}`));
        ul.append(li);
      }
      sec.append(ul);
      out.push(sec);
    }
    const kept = b.items.filter((i) => i.existing);
    if (kept.length) out.push(el('p', 'meta', __('Bereits vorhanden, bleibt unverändert: {names}', { names: kept.map((i) => i.name).join(', ') })));
    // Riskante Teile einzeln bestätigen
    for (const i of fresh.filter((x) => x.risk)) {
      const row = el('label', 'check notice warn');
      const box = el('input');
      box.type = 'checkbox';
      box.dataset.role = 'ai-draft-risk';
      box.addEventListener('change', syncButtons);
      riskBoxes.push(box);
      row.append(box, el('span', undefined, __('„{name}“: {risk} – bestätigen', { name: i.name, risk: i.risk ?? '' })));
      out.push(row);
    }
    if (b.problems.length) {
      const box = problemList(__('Übersprungen ({n}) – der Rest wird umgesetzt:', { n: b.problems.length }), b.problems, 'warn', 'ai-draft-problems');
      const corr = button(__('Korrekturauftrag kopieren'), 'ghost small', () => copy(aiCorrectionPrompt(original || aiDraftPrompt(promptInput()), lastAnswer, [...b.problems, ...b.errors]), __('Korrekturauftrag')));
      corr.dataset.role = 'ai-draft-correction';
      box.append(corr);
      out.push(box);
    }
    if (b.errors.length) out.push(problemList(__('Der Entwurf kann so nicht angelegt werden:'), b.errors, 'bad', 'ai-draft-errors'));
    preview.replaceChildren(...out);
    syncButtons();
  }

  syncButtons();
  d.append(form);
  d.showModal();
  desc.focus();
}
