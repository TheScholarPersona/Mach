/**
 * HTML-Apps (Stufe K1, ADR-0035): eingelesene interaktive HTML-Dateien in FORGE ausführen.
 * Die Datei läuft im Runner (dieselbe forge.html mit #forge-runner) in einem Iframe mit sandbox="allow-scripts …"
 * OHNE allow-same-origin: opake Herkunft, kein Zugriff auf FORGE-Seite, -Speicher oder Netzwerk. Der Zustand
 * (Ersatz-localStorage) wird über Nachrichten in FORGE gespeichert.
 */
import type { HtmlAnalysis, HtmlAppSummary } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, confirmBox, el, toast } from './dom.ts';
import { deliver, pickFile } from './files.ts';

export const HTML_ACCEPT = '.html,.htm,text/html';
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
  if (a.external.length) out.push(`Lädt ${a.external.length} externe ${a.external.length === 1 ? 'Datei' : 'Dateien'} (z. B. ${a.external.slice(0, 2).join(', ')}) – in FORGE blockiert (kein Internetzugriff). Abhilfe: eine Fassung mit eingebetteten Bibliotheken einlesen.`);
  if (a.uses.network) out.push('Nutzt Netzwerkzugriffe (fetch/XMLHttpRequest) – in FORGE blockiert.');
  if (a.uses.indexedDB) out.push('Nutzt IndexedDB – dort abgelegte Daten bleiben nicht erhalten (nur localStorage wird in FORGE gespeichert).');
  if (a.uses.cookies) out.push('Nutzt Cookies – in der Sandbox nicht verfügbar.');
  return out;
}

/** Datei wählen und als neue HTML-App einlesen; liefert die ID. */
export async function importHtmlFile(api: ForgeApi): Promise<string | null> {
  const f = await pickFile(HTML_ACCEPT);
  if (!f) return null;
  const r = await api.importHtmlApp({ bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name });
  if (!r.ok) {
    toast(r.error.message, 'bad');
    return null;
  }
  const notes = analysisNotes(r.value.analysis);
  toast(notes.length ? `„${r.value.name}“ eingelesen – ${notes.length} Hinweis${notes.length === 1 ? '' : 'e'}` : `„${r.value.name}“ eingelesen`, notes.length ? 'bad' : 'ok');
  return r.value.id;
}

export interface HtmlAppNav {
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}

export async function renderHtmlAppPage(root: HTMLElement, api: ForgeApi, id: string, nav: HtmlAppNav): Promise<void> {
  const info: HtmlAppSummary | undefined = (await api.listHtmlApps()).find((a) => a.id === id);
  if (!info) return void root.replaceChildren(el('p', 'empty', 'Diese HTML-App gibt es nicht mehr.'));
  const page = el('div', 'html-app');
  page.dataset.htmlApp = id;
  const head = el('header', 'html-app-head');
  const title = el('h1', 'page-title', info.name);
  const meta = el('p', 'meta', `Fassung ${info.version} · ${kb(info.size)}${info.stateKeys ? ` · gespeicherter Zustand ${kb(info.stateBytes)}` : ''} · läuft isoliert ohne Internet`);
  meta.dataset.role = 'html-meta';
  const actions = el('div', 'diag-actions');
  const frameBox = el('div', 'html-frame-box');
  const notes = el('div', 'html-notes');
  head.append(title, meta, actions);
  page.append(head, notes, frameBox);
  root.replaceChildren(page);

  const shownNotes = analysisNotes(info.analysis as HtmlAnalysis | undefined);
  if (shownNotes.length) {
    const box = el('details', 'notice-box');
    box.dataset.role = 'html-notes';
    box.append(el('summary', undefined, `${shownNotes.length} Hinweis${shownNotes.length === 1 ? '' : 'e'} zu dieser Datei`), ...shownNotes.map((n) => el('p', undefined, n)));
    notes.append(box);
  }

  let frame: HTMLIFrameElement | null = null;
  let saving: Promise<unknown> = Promise.resolve();
  const onMessage = (e: MessageEvent) => {
    if (!frame || !frame.isConnected) return void window.removeEventListener('message', onMessage);
    if (e.source !== frame.contentWindow) return; // nur der eigene Runner
    const d = e.data as { type?: string } | null;
    if (d?.type === 'forge:ready') void start();
    else if (d?.type === 'forge:state') {
      // Nacheinander speichern (Reihenfolge der Änderungen bleibt erhalten)
      saving = saving.then(async () => {
        const r = await api.saveHtmlState(id, d);
        if (!r.ok) toast(`Zustand nicht gespeichert: ${r.error.message}`, 'bad');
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
  const mount = () => {
    if (location.protocol === 'file:') {
      frameBox.replaceChildren(el('p', 'notice-text', 'HTML-Apps brauchen eine http(s)- oder localhost-Adresse (nicht file://), damit sie sicher isoliert laufen.'));
      return;
    }
    frame = el('iframe', 'html-frame');
    frame.setAttribute('sandbox', SANDBOX);
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.title = info.name;
    frame.src = runnerUrl();
    frameBox.replaceChildren(frame);
  };
  window.addEventListener('message', onMessage);

  actions.append(
    button('Neu starten', 'ghost small', () => mount()),
    button('Neue Fassung einlesen …', 'ghost small', async () => {
      const f = await pickFile(HTML_ACCEPT);
      if (!f) return;
      const r = await api.updateHtmlApp(id, { bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name });
      if (!r.ok) return void toast(r.error.message, 'bad');
      toast(`Fassung ${r.value.version} eingelesen – gespeicherter Zustand bleibt erhalten`);
      await nav.onChanged();
    }),
    button('Fassungen …', 'ghost small', () => openVersions(api, id, nav)),
    button('Herunterladen', 'ghost small', async () => {
      const f = await api.htmlFile(id);
      if (f) await deliver(f);
    }),
    button('Umbenennen', 'ghost small', async () => {
      const name = prompt('Neuer Name', info.name);
      if (!name) return;
      const r = await api.renameHtmlApp(id, name);
      if (!r.ok) return void toast(r.error.message, 'bad');
      await nav.onChanged();
    }),
    button('Löschen', 'ghost small danger', async () => {
      if (!(await confirmBox(`„${info.name}“ löschen?`, 'Die HTML-App, alle Fassungen und ihr gespeicherter Zustand werden entfernt. Ein Backup davor ist empfehlenswert.', 'Löschen'))) return;
      const r = await api.deleteHtmlApp(id);
      if (!r.ok) return void toast(r.error.message, 'bad');
      toast(`„${info.name}“ gelöscht`);
      await nav.onDeleted();
    }),
  );
  mount();
}

async function openVersions(api: ForgeApi, id: string, nav: HtmlAppNav): Promise<void> {
  const versions = await api.htmlVersions(id);
  const d = el('dialog', 'sheet');
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  const box = el('div', 'form');
  box.append(el('h2', undefined, 'Fassungen'), el('p', 'meta', 'Die letzten 10 Fassungen bleiben erhalten. Eine frühere Fassung wird als neue Fassung übernommen; der gespeicherte Zustand bleibt.'));
  const ul = el('ul', 'version-list');
  versions.forEach((v, i) => {
    const li = el('li', 'version');
    li.append(el('span', undefined, `Fassung ${v.version}${i === 0 ? ' (aktuell)' : ''} · ${new Date(v.createdAt).toLocaleString('de-DE')} · ${kb(v.size)}${v.fileName ? ` · ${v.fileName}` : ''}`));
    const acts = el('span', 'diag-actions');
    acts.append(button('Herunterladen', 'ghost small', async () => {
      const f = await api.htmlFile(id, v.version);
      if (f) await deliver(f);
    }));
    if (i > 0)
      acts.append(button('Diese Fassung übernehmen', 'ghost small', async () => {
        const r = await api.restoreHtmlVersion(id, v.version);
        if (!r.ok) return void toast(r.error.message, 'bad');
        d.close();
        toast(`Fassung ${v.version} als Fassung ${r.value.version} übernommen`);
        await nav.onChanged();
      }));
    li.append(acts);
    ul.append(li);
  });
  const actions = el('div', 'form-actions');
  actions.append(el('span', 'spacer'), button('Schließen', 'primary', () => d.close()));
  box.append(ul, actions);
  d.append(box);
  d.showModal();
}
