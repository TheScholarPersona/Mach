/**
 * HTML-Apps (Stufe K1, ADR-0035): eingelesene interaktive HTML-Dateien in CUONG OS ausführen.
 * Die Datei läuft im Runner (dieselbe cuong-os.html mit #forge-runner) in einem Iframe mit sandbox="allow-scripts …"
 * OHNE allow-same-origin: opake Herkunft, kein Zugriff auf CUONG-OS-Seite, -Speicher oder Netzwerk. Der Zustand
 * (Ersatz-localStorage) wird über Nachrichten in CUONG OS gespeichert.
 */
import type { BundleFile, HtmlAnalysis, HtmlAppSummary } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, confirmBox, el, toast } from './dom.ts';
import { canPickFolder, deliver, pickFile, pickFiles } from './files.ts';
import { __ } from './i18n.ts';

export const HTML_ACCEPT = '.html,.htm,text/html';
/** Begleitdateien einer HTML-App (Skripte, Stile, Daten, Bilder, Schriften, Medien). */
export const RESOURCE_ACCEPT = '.js,.mjs,.css,.json,.svg,.png,.jpg,.jpeg,.gif,.webp,.avif,.ico,.bmp,.woff,.woff2,.ttf,.otf,.mp3,.wav,.ogg,.mp4,.webm,.txt,.csv';
const isHtmlName = (n: string) => /\.x?html?$/i.test(n);
/** Pfad der Datei (bei Ordnerauswahl relativ zum Ordner). */
const pathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
async function toBundle(files: File[]): Promise<BundleFile[]> {
  return Promise.all(files.map(async (f) => ({ name: pathOf(f), bytes: new Uint8Array(await f.arrayBuffer()), ...(f.type ? { mime: f.type } : {}) })));
}
const SANDBOX = 'allow-scripts allow-forms allow-modals allow-downloads';
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`);

/** Adresse des Runners: dieselbe Datei mit #forge-runner. */
export function runnerUrl(): string {
  return `${location.href.split('#')[0]}#forge-runner`;
}

/** Hinweise aus der Analyse (blockierte externe Inhalte, nicht ersetzte Speicher). */
export function analysisNotes(a: HtmlAnalysis | undefined): string[] {
  if (!a) return [];
  const out: string[] = [];
  if (a.local?.length) out.push((a.local.length === 1 ? __('Verweist auf 1 Begleitdatei (z. B. {list}), die nicht eingebettet ist. Abhilfe: „Dateien ergänzen …“ und die Dateien aus dem Ordner der HTML-Datei wählen.', { list: a.local.slice(0, 3).join(', ') }) : __('Verweist auf {n} Begleitdateien (z. B. {list}), die nicht eingebettet sind. Abhilfe: „Dateien ergänzen …“ und die Dateien aus dem Ordner der HTML-Datei wählen.', { n: a.local.length, list: a.local.slice(0, 3).join(', ') })));
  if (a.external.length) out.push((a.external.length === 1 ? __('Lädt 1 externe Datei (z. B. {list}) – in CUONG OS blockiert (kein Internetzugriff). Abhilfe: die Datei einmal herunterladen und über „Dateien ergänzen …“ einbetten.', { list: a.external.slice(0, 2).join(', ') }) : __('Lädt {n} externe Dateien (z. B. {list}) – in CUONG OS blockiert (kein Internetzugriff). Abhilfe: die Datei einmal herunterladen und über „Dateien ergänzen …“ einbetten.', { n: a.external.length, list: a.external.slice(0, 2).join(', ') })));
  if (a.uses.network) out.push(__('Nutzt Netzwerkzugriffe (fetch/XMLHttpRequest) – in CUONG OS blockiert.'));
  if (a.uses.indexedDB) out.push(__('Nutzt IndexedDB – dort abgelegte Daten bleiben nicht erhalten (nur localStorage wird in CUONG OS gespeichert).'));
  if (a.uses.cookies) out.push(__('Nutzt Cookies – in der Sandbox nicht verfügbar.'));
  return out;
}

/**
 * HTML-App einlesen; liefert die ID. Wählbar: eine HTML-Datei, mehrere Dateien (HTML + Skripte, Stile, Bilder)
 * oder ein ganzer Ordner – Begleitdateien werden eingebettet (Stufe K2a). Bei mehreren HTML-Dateien gilt index.html.
 */
export async function importHtmlFile(api: ForgeApi, opts: { directory?: boolean } = {}): Promise<string | null> {
  const picked = await pickFiles(`${HTML_ACCEPT},${RESOURCE_ACCEPT}`, opts);
  if (!picked.length) return null;
  const htmls = picked.filter((f) => isHtmlName(f.name));
  const main = htmls.find((f) => /^index\.html?$/i.test(f.name)) ?? htmls.sort((a, b) => pathOf(a).split('/').length - pathOf(b).split('/').length)[0];
  if (!main) {
    toast(__('Keine HTML-Datei ausgewählt'), 'bad');
    return null;
  }
  const others = picked.filter((f) => f !== main);
  const r = await api.importHtmlApp({ bytes: new Uint8Array(await main.arrayBuffer()), fileName: pathOf(main), ...(others.length ? { files: await toBundle(others) } : {}) });
  if (!r.ok) {
    toast(r.error.message, 'bad');
    return null;
  }
  const notes = analysisNotes(r.value.analysis);
  const emb = r.value.inlined.length ? (r.value.inlined.length === 1 ? __(' · 1 Datei eingebettet') : __(' · {n} Dateien eingebettet', { n: r.value.inlined.length })) : '';
  toast(__('„{name}“ eingelesen', { name: r.value.name }) + emb + (notes.length === 1 ? __(' – 1 Hinweis') : notes.length ? __(' – {n} Hinweise', { n: notes.length }) : ''), notes.length ? 'bad' : 'ok');
  return r.value.id;
}

/** Ordner einlesen, wo möglich (Desktop). */
export const canImportFolder = canPickFolder;

/** Hinweis zu einer Meldung aus dem Runner (Stufe K2a). */
export function diagHint(d: { kind: string; message: string; source?: string }): string {
  const src = d.source ?? '';
  if (d.kind === 'blocked' && /^(?:https?:)?\/\//i.test(src)) return __('Externe Datei blockiert: {src} – herunterladen und über „Dateien ergänzen …“ einbetten.', { src });
  if (d.kind === 'blocked' && /^(connect|frame|worker|form-action|child)/.test(d.message)) return __('Blockiert ({message}): HTML-Apps dürfen kein Netz, keine eingebetteten Seiten und keine Worker nutzen.', { message: d.message });
  if (d.kind === 'blocked') return __('Nicht geladen: {src} – fehlt die Datei? Über „Dateien ergänzen …“ einbetten.', { src: src || d.message });
  if (/indexedDB|IDBFactory|SecurityError/i.test(d.message)) return __('{message} – IndexedDB und ähnliche Speicher sind in der Sandbox gesperrt; nur localStorage wird in CUONG OS gespeichert.', { message: d.message });
  return `${d.kind === 'rejection' ? __('Unbehandelter Fehler') : __('Skriptfehler')}: ${d.message}${src ? ` (${src})` : ''}`;
}

export interface HtmlAppNav {
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
  openApp: (appId: string) => Promise<void>;
}

export async function renderHtmlAppPage(root: HTMLElement, api: ForgeApi, id: string, nav: HtmlAppNav): Promise<void> {
  const info: HtmlAppSummary | undefined = (await api.listHtmlApps()).find((a) => a.id === id);
  if (!info) return void root.replaceChildren(el('p', 'empty', __('Diese HTML-App gibt es nicht mehr.')));
  const page = el('div', 'html-app');
  page.dataset.htmlApp = id;
  const head = el('header', 'html-app-head');
  const title = el('h1', 'page-title', info.name);
  const access = info.grants.length ? (info.grants.length === 1 ? __(' · Datenzugriff auf 1 Tabelle') : __(' · Datenzugriff auf {n} Tabellen', { n: info.grants.length })) : '';
  const meta = el('p', 'meta', __('Fassung {v} · {size}', { v: info.version, size: kb(info.size) }) + (info.stateKeys ? __(' · gespeicherter Zustand {size}', { size: kb(info.stateBytes) }) : '') + access + __(' · läuft isoliert ohne Internet'));
  meta.dataset.role = 'html-meta';
  const actions = el('div', 'diag-actions');
  const frameBox = el('div', 'html-frame-box');
  const notes = el('div', 'html-notes');
  head.append(el('p', 'eyebrow', __('HTML-App · isoliert')), title, meta, actions);
  page.append(head, notes, frameBox);
  root.replaceChildren(page);

  if (info.archived) {
    // Abgelöst (Stufe K1b): läuft weiter zum Nachsehen, speichert aber nichts mehr
    const apps = await api.listApps();
    const target = apps.find((a) => a.id === info.replacedBy);
    const box = el('div', 'notice-box archived');
    box.dataset.role = 'html-archived';
    box.append(el('p', undefined, (target ? __('Abgelöst durch die App „{name}“ – diese HTML-App läuft nur noch zum Nachsehen; Änderungen werden nicht gespeichert.', { name: target.name }) : __('Abgelöst – diese HTML-App läuft nur noch zum Nachsehen; Änderungen werden nicht gespeichert.'))));
    const acts = el('div', 'diag-actions');
    if (target) acts.append(button(__('Zur App „{name}“', { name: target.name }), 'primary small', () => nav.openApp(target.id)));
    acts.append(button(__('Wieder aktivieren'), 'ghost small', async () => {
      const r = await api.unarchiveHtmlApp(id);
      if (!r.ok) return void toast(r.error.message, 'bad');
      toast(__('HTML-App wieder aktiv – Änderungen werden wieder gespeichert'));
      await nav.onChanged();
    }));
    box.append(acts);
    notes.append(box);
  }
  const shownNotes = analysisNotes(info.analysis as HtmlAnalysis | undefined);
  if (shownNotes.length) {
    const box = el('details', 'notice-box');
    box.dataset.role = 'html-notes';
    box.append(el('summary', undefined, (shownNotes.length === 1 ? __('1 Hinweis zu dieser Datei') : __('{n} Hinweise zu dieser Datei', { n: shownNotes.length }))), ...shownNotes.map((n) => el('p', undefined, n)));
    notes.append(box);
  }

  // Probleme beim Ausführen (Stufe K2a): gesammelt und mit Abhilfe angezeigt
  const diagBox = el('details', 'notice-box diag-box');
  diagBox.dataset.role = 'html-diag';
  diagBox.hidden = true;
  const diagSummary = el('summary');
  const diagList = el('ul', 'diag-list');
  diagBox.append(diagSummary, diagList);
  notes.append(diagBox);
  const seen = new Set<string>();
  const addDiag = (text: string) => {
    if (seen.has(text) || seen.size >= 30) return;
    seen.add(text);
    diagList.append(el('li', undefined, text));
    diagBox.hidden = false;
    diagSummary.textContent = (seen.size === 1 ? __('1 Problem beim Ausführen') : __('{n} Probleme beim Ausführen', { n: seen.size }));
    if (seen.size === 1) diagBox.open = true;
  };
  let readyTimer: ReturnType<typeof setTimeout> | undefined;

  let frame: HTMLIFrameElement | null = null;
  let saving: Promise<unknown> = Promise.resolve();
  const onMessage = (e: MessageEvent) => {
    if (!frame || !frame.isConnected) return void window.removeEventListener('message', onMessage);
    if (e.source !== frame.contentWindow) return; // nur der eigene Runner
    const d = e.data as { type?: string } | null;
    if (d?.type === 'forge:ready') {
      clearTimeout(readyTimer);
      void start();
    } else if (d?.type === 'forge:call') {
      // Datenbrücke (Stufe K2b): Prüfung und Ausführung im Dienst; Antwort nur an das eigene Runner-Fenster
      const c = d as { id?: unknown; call?: unknown };
      const win = frame?.contentWindow;
      if (typeof c.id !== 'number' || !win) return;
      const callId = c.id;
      void api.htmlBridge(id, c.call).then((r) => win.postMessage(r.ok ? { type: 'forge:result', id: callId, ok: true, value: r.value } : { type: 'forge:result', id: callId, ok: false, error: { code: r.error.code, message: r.error.message } }, '*'));
    } else if (d?.type === 'forge:diag') {
      const x = d as { kind?: unknown; message?: unknown; source?: unknown };
      if (typeof x.kind === 'string' && typeof x.message === 'string') addDiag(diagHint({ kind: x.kind, message: x.message.slice(0, 500), ...(typeof x.source === 'string' ? { source: x.source.slice(0, 300) } : {}) }));
    }
    else if (d?.type === 'forge:state' && !info.archived) {
      // Nacheinander speichern (Reihenfolge der Änderungen bleibt erhalten)
      saving = saving.then(async () => {
        const r = await api.saveHtmlState(id, d);
        if (!r.ok) toast(__('Zustand nicht gespeichert: {message}', { message: r.error.message }), 'bad');
      });
    }
  };
  const start = async () => {
    await saving;
    const app = await api.openHtmlApp(id);
    if (!app || !frame?.contentWindow) return;
    // Zielherkunft '*': der Runner hat eine opake Herkunft („null“); gesendet wird nur an das eigene Iframe-Fenster
    frame.contentWindow.postMessage({ type: 'forge:load', html: app.html, state: app.state }, '*');
  };
  /** Beschreibung der laufenden Seite vom Runner holen (Formulare, Tabellen); null, wenn er nicht antwortet. */
  const inspect = (): Promise<unknown> =>
    new Promise((resolve) => {
      const win = frame?.contentWindow;
      if (!win) return resolve(null);
      const done = (v: unknown) => {
        window.removeEventListener('message', onStructure);
        clearTimeout(t);
        resolve(v);
      };
      const onStructure = (e: MessageEvent) => {
        if (e.source === win && (e.data as { type?: string } | null)?.type === 'forge:structure') done((e.data as { structure: unknown }).structure);
      };
      const t = setTimeout(() => done(null), 3000);
      window.addEventListener('message', onStructure);
      win.postMessage({ type: 'forge:inspect' }, '*');
    });
  const mount = () => {
    if (location.protocol === 'file:') {
      frameBox.replaceChildren(el('p', 'notice-text', __('HTML-Apps brauchen eine http(s)- oder localhost-Adresse (nicht file://), damit sie sicher isoliert laufen.')));
      return;
    }
    frame = el('iframe', 'html-frame');
    frame.setAttribute('sandbox', SANDBOX);
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.title = info.name;
    frame.src = runnerUrl();
    frameBox.replaceChildren(frame);
    seen.clear();
    diagList.replaceChildren();
    diagBox.hidden = true;
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => addDiag(__('Der Runner hat nicht geantwortet. Wird CUONG OS in einem eingebetteten Rahmen oder mit einer Erweiterung geöffnet, die Skripte blockiert? CUONG OS direkt über http(s) oder localhost öffnen.')), 8000);
  };
  window.addEventListener('message', onMessage);

  if (!info.archived) {
    const conv = button(__('In CUONG-OS-App umwandeln …'), 'primary small', async () => openConversion(api, id, nav, await inspect()));
    conv.dataset.role = 'html-convert';
    actions.append(conv);
  }
  actions.append(
    button(__('Neu starten'), 'ghost small', () => mount()),
    button(__('Neue Fassung einlesen …'), 'ghost small', async () => {
      const f = await pickFile(HTML_ACCEPT);
      if (!f) return;
      const r = await api.updateHtmlApp(id, { bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name });
      if (!r.ok) return void toast(r.error.message, 'bad');
      toast(__('Fassung {v} eingelesen – gespeicherter Zustand bleibt erhalten', { v: r.value.version }));
      await nav.onChanged();
    }),
    Object.assign(button(__('Datenzugriff …'), 'ghost small', () => openGrants(api, info, nav)), { title: __('CUONG-OS-Tabellen für diese HTML-App freigeben (window.forge)') }),
    Object.assign(button(__('Dateien ergänzen …'), 'ghost small', async () => {
      const files = await pickFiles(RESOURCE_ACCEPT);
      if (!files.length) return;
      const r = await api.addHtmlResources(id, await toBundle(files));
      if (!r.ok) return void toast(r.error.message, 'bad');
      if (!r.value.inlined.length) return void toast(__('Keine der gewählten Dateien wird von der HTML-App verwendet') + (r.value.missing.length ? __(' – erwartet z. B. {list}', { list: r.value.missing.slice(0, 2).join(', ') }) : ''), 'bad');
      toast((r.value.inlined.length === 1 ? __('1 Datei eingebettet – Fassung {v}', { v: String(r.value.version) }) : __('{n} Dateien eingebettet – Fassung {v}', { n: r.value.inlined.length, v: String(r.value.version) })) + (r.value.missing.length ? __(' · noch {n} offen', { n: r.value.missing.length }) : ''));
      await nav.onChanged();
    }), { title: __('Begleitdateien (Skripte, Stile, Bilder) oder heruntergeladene Bibliotheken einbetten') }),
    button(__('Fassungen …'), 'ghost small', () => openVersions(api, id, nav)),
    button(__('Herunterladen'), 'ghost small', async () => {
      const f = await api.htmlFile(id);
      if (f) await deliver(f);
    }),
    button(__('Umbenennen'), 'ghost small', async () => {
      const name = prompt(__('Neuer Name'), info.name);
      if (!name) return;
      const r = await api.renameHtmlApp(id, name);
      if (!r.ok) return void toast(r.error.message, 'bad');
      await nav.onChanged();
    }),
    button(__('Löschen'), 'ghost small danger', async () => {
      if (!(await confirmBox(__('„{name}“ löschen?', { name: info.name }), __('Die HTML-App, alle Fassungen und ihr gespeicherter Zustand werden entfernt. Ein Backup davor ist empfehlenswert.'), __('Löschen')))) return;
      const r = await api.deleteHtmlApp(id);
      if (!r.ok) return void toast(r.error.message, 'bad');
      toast(__('„{name}“ gelöscht', { name: info.name }));
      await nav.onDeleted();
    }),
  );
  mount();
}

/** Datenzugriff (Stufe K2b): je CUONG-OS-Tabelle kein Zugriff, Lesen oder Lesen und Schreiben. */
async function openGrants(api: ForgeApi, info: HtmlAppSummary, nav: HtmlAppNav): Promise<void> {
  const d = el('dialog', 'sheet');
  d.dataset.role = 'html-grants-dialog';
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  const form = el('form', 'form');
  form.noValidate = true;
  form.append(
    el('h2', undefined, __('Datenzugriff für „{name}“', { name: info.name })),
    el('p', 'meta', __('Die HTML-App erreicht freigegebene Tabellen über window.forge (tables, list, get, create, update, remove). Änderungen laufen wie jede Eingabe über das Journal und lassen sich rückgängig machen; Struktur und andere Tabellen bleiben unerreichbar.')),
  );
  const selects: { appId: string; tableId: string; sel: HTMLSelectElement }[] = [];
  for (const a of await api.listApps()) {
    const def = await api.getDefinition(a.id);
    const fs = el('fieldset', 'form-section');
    fs.append(el('legend', undefined, a.name));
    for (const t of def.tables.filter((x) => !x.archived)) {
      const row = el('label', 'grant-row');
      const sel = el('select');
      sel.setAttribute('aria-label', __('Zugriff auf {app} · {table}', { app: a.name, table: t.name }));
      sel.dataset.tableId = t.id;
      for (const [v, l] of [['', __('Kein Zugriff')], ['read', __('Lesen')], ['write', __('Lesen und schreiben')]] as const) {
        const o = el('option', undefined, l);
        o.value = v;
        sel.append(o);
      }
      sel.value = info.grants.find((g) => g.tableId === t.id)?.mode ?? '';
      row.append(el('span', undefined, t.name), sel);
      fs.append(row);
      selects.push({ appId: a.id, tableId: t.id, sel });
    }
    form.append(fs);
  }
  const actions = el('div', 'form-actions');
  const save = el('button', 'primary', __('Speichern'));
  save.type = 'submit';
  actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => d.close()), save);
  form.append(actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const grants = selects.filter((s) => s.sel.value).map((s) => ({ appId: s.appId, tableId: s.tableId, mode: s.sel.value as 'read' | 'write' }));
    const r = await api.setHtmlGrants(info.id, grants);
    if (!r.ok) return void toast(r.error.message, 'bad');
    d.close();
    toast(grants.length === 1 ? __('Datenzugriff auf 1 Tabelle freigegeben') : grants.length ? __('Datenzugriff auf {n} Tabellen freigegeben', { n: grants.length }) : __('Kein Datenzugriff mehr'));
    await nav.onChanged();
  });
  d.append(form);
  d.showModal();
}

/** Umwandeln und ablösen (Stufe K1b): Vorschau, Name, Daten übernehmen, danach HTML-App archivieren. */
async function openConversion(api: ForgeApi, id: string, nav: HtmlAppNav, structure: unknown): Promise<void> {
  const p = await api.htmlConversionPreview(id, structure);
  if (!p.ok) return void toast(p.error.message, 'bad');
  const rep = p.value.report;
  const generic = p.value.kind === 'generic';
  const picks = new Map<string, HTMLInputElement>();
  const d = el('dialog', 'sheet');
  d.dataset.role = 'html-convert-dialog';
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  const form = el('form', 'form');
  form.noValidate = true;
  form.append(
    el('h2', undefined, __('In CUONG-OS-App umwandeln')),
    el(
      'p',
      'meta',
      generic
        ? __('Erkannt aus der laufenden Seite und den gespeicherten Daten. Bitte wählen, welche Kandidaten zu Tabellen werden; Feldtypen sind aus Eingabeart und Werten abgeleitet und lassen sich danach im Studio ändern. Programmlogik wird nicht übernommen.')
        : __('Erkannt: Modul aus Studio 3.0. Die Register werden zu Tabellen mit Feldern, Auswahllisten und Verknüpfungen; gespeicherte Daten werden geprüft übernommen. Programmlogik der HTML-Datei (Berechnungen, Abläufe) wird nicht übernommen.'),
    ),
  );
  const nameIn = el('input');
  nameIn.id = 'convert-name';
  nameIn.value = p.value.name;
  const nl = el('label', 'field-label', __('Name der neuen App'));
  nl.htmlFor = nameIn.id;
  const nw = el('div', 'field');
  nw.append(nl, nameIn);
  form.append(nw);
  if (generic) {
    // Kandidaten zur Auswahl (Formulare, Tabellen, gespeicherte Datenlisten)
    const list = el('ul', 'convert-candidates');
    list.dataset.role = 'convert-candidates';
    for (const c of p.value.candidates) {
      const li = el('li', 'convert-candidate');
      li.dataset.candidate = c.id;
      const lab = el('label', 'check');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = c.suggested;
      picks.set(c.id, cb);
      lab.append(cb, el('span', 'field-label', `${c.name} – ${c.origin}${c.records ? __(', {n} Einträge', { n: c.records }) : ''}`));
      const TYPE: Record<string, string> = { text: __('Text'), long_text: __('Langtext'), integer: __('Zahl'), decimal: __('Dezimal'), currency: '€', date: __('Datum'), datetime: __('Datum/Zeit'), time: __('Zeit'), boolean: __('Ja/Nein'), single_select: __('Auswahl'), multi_select: __('Mehrfach'), email: __('E-Mail'), phone: __('Telefon'), url: __('Link') };
      li.append(lab, el('p', 'meta', c.fields.slice(0, 12).map((f) => `${f.label} (${TYPE[f.type] ?? f.type})`).join(', ') + (c.fields.length > 12 ? ` … +${c.fields.length - 12}` : '')));
      list.append(li);
    }
    form.append(list);
  }
  const tbl = el('table', 'history-changes convert-preview');
  tbl.hidden = generic;
  const hr = el('tr');
  hr.append(el('th', undefined, __('Tabelle')), el('th', undefined, __('Felder')), el('th', undefined, __('Einträge')));
  const thead = el('thead');
  thead.append(hr);
  const tb = el('tbody');
  for (const t of rep.tables) {
    const tr = el('tr');
    tr.append(el('td', undefined, t.name), el('td', undefined, String(t.fields)), el('td', undefined, String(t.records)));
    tb.append(tr);
  }
  tbl.append(thead, tb);
  form.append(tbl);
  if (!generic) form.append(el('p', 'meta', __('{t} Tabellen, {r} Verknüpfungen, {n} Einträge.', { t: rep.tables.length, r: rep.relations, n: rep.records })));
  const issues = [...rep.skipped, ...(rep.droppedValues ? [__('{n} ungültige oder verwaiste Werte werden ausgelassen (z. B. Verweise auf gelöschte Einträge, ungültige Daten).', { n: rep.droppedValues })] : [])];
  if (issues.length) {
    const box = el('details', 'notice-box');
    box.append(el('summary', undefined, (issues.length === 1 ? __('1 Hinweis') : __('{n} Hinweise', { n: issues.length }))), ...issues.map((x) => el('p', undefined, x)));
    form.append(box);
  }
  const dataBox = el('label', 'check');
  const dataCb = el('input');
  dataCb.type = 'checkbox';
  const anyData = generic ? p.value.candidates.some((c) => c.records > 0) : rep.records > 0;
  dataCb.checked = anyData;
  dataCb.disabled = !anyData;
  dataBox.append(dataCb, el('span', 'field-label', !anyData ? __('Keine gespeicherten Daten gefunden') : generic ? __('Daten der gewählten Tabellen übernehmen') : __('Daten übernehmen ({n} Einträge)', { n: rep.records })));
  form.append(dataBox, el('p', 'meta', __('Danach wird die HTML-App als „abgelöst“ archiviert: Sie bleibt zum Nachsehen erhalten, speichert aber nichts mehr. Wieder aktivieren ist möglich.')));
  const err = el('div', 'form-error');
  err.setAttribute('role', 'alert');
  const actions = el('div', 'form-actions');
  const ok = el('button', 'primary', __('Umwandeln und ablösen'));
  ok.type = 'submit';
  actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => d.close()), ok);
  form.append(err, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    ok.disabled = true;
    const include = generic ? [...picks].filter(([, cb]) => cb.checked).map(([cid]) => cid) : undefined;
    if (include && !include.length) {
      ok.disabled = false;
      return void (err.textContent = __('Bitte mindestens eine Tabelle auswählen'));
    }
    const r = await api.convertHtmlApp(id, { name: nameIn.value, withData: dataCb.checked, archive: true, ...(generic ? { structure, include } : {}) });
    ok.disabled = false;
    if (!r.ok) return void (err.textContent = r.error.message);
    d.close();
    if (r.value.dataError) toast(__('App angelegt, Daten nicht übernommen: {error} – die HTML-App bleibt aktiv', { error: r.value.dataError }), 'bad');
    else toast(__('App angelegt mit {n} Einträgen – HTML-App abgelöst', { n: r.value.records }));
    await nav.openApp(r.value.appId);
  });
  d.append(form);
  d.showModal();
  nameIn.focus();
}

async function openVersions(api: ForgeApi, id: string, nav: HtmlAppNav): Promise<void> {
  const versions = await api.htmlVersions(id);
  const d = el('dialog', 'sheet');
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  const box = el('div', 'form');
  box.append(el('h2', undefined, __('Fassungen')), el('p', 'meta', __('Die letzten 10 Fassungen bleiben erhalten. Eine frühere Fassung wird als neue Fassung übernommen; der gespeicherte Zustand bleibt.')));
  const ul = el('ul', 'version-list');
  versions.forEach((v, i) => {
    const li = el('li', 'version');
    li.append(el('span', undefined, (i === 0 ? __('Fassung {v} (aktuell)', { v: v.version }) : __('Fassung {v}', { v: v.version })) + ` · ${new Date(v.createdAt).toLocaleString('de-DE')} · ${kb(v.size)}${v.fileName ? ` · ${v.fileName}` : ''}`));
    const acts = el('span', 'diag-actions');
    acts.append(button(__('Herunterladen'), 'ghost small', async () => {
      const f = await api.htmlFile(id, v.version);
      if (f) await deliver(f);
    }));
    if (i > 0)
      acts.append(button(__('Diese Fassung übernehmen'), 'ghost small', async () => {
        const r = await api.restoreHtmlVersion(id, v.version);
        if (!r.ok) return void toast(r.error.message, 'bad');
        d.close();
        toast(__('Fassung {v} als Fassung {new} übernommen', { v: v.version, new: r.value.version }));
        await nav.onChanged();
      }));
    li.append(acts);
    ul.append(li);
  });
  const actions = el('div', 'form-actions');
  actions.append(el('span', 'spacer'), button(__('Schließen'), 'primary', () => d.close()));
  box.append(ul, actions);
  d.append(box);
  d.showModal();
}
