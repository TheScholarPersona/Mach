/**
 * Verbindung zum lokalen REST-Relay (Stufe R2, ADR-0047): Solange CUONG OS geöffnet und die REST-API eingeschaltet ist,
 * holt diese Schleife Aufträge beim Relay ab (lange Abfrage), lässt sie vom Dienst ausführen (Freigaben, Commands, Journal)
 * und liefert die Antwort zurück. Netzwerkregel: Das Relay muss unter „Netz-Freigaben“ stehen (ab Werk: localhost).
 */
import type { ForgeApi } from '../worker/protocol.ts';
import { aiAppStructure, aiDraftGuide, aiDraftProposal, aiExtensionProposal, checkAiDraft, startDraft } from '@forge/studio-core';
import { __ } from './i18n.ts';

export interface RelayStatus {
  state: 'aus' | 'verbinde' | 'verbunden' | 'getrennt';
  detail: string;
  handled: number;
}

let generation = 0;
let abort: AbortController | null = null;
let status: RelayStatus = { state: 'aus', detail: '', handled: 0 };
const listeners = new Set<(s: RelayStatus) => void>();
const set = (s: Partial<RelayStatus>) => {
  status = { ...status, ...s };
  for (const l of listeners) l(status);
};

export const relayStatus = (): RelayStatus => status;

/** Agenten-API (ADR-0060): Bescheid, sobald ein Agent einen Vorschlag eingereicht hat. */
const proposalListeners = new Set<(p: { agent: string; tableName: string; method: string }) => void>();
export function onProposal(fn: (p: { agent: string; tableName: string; method: string }) => void): () => void {
  proposalListeners.add(fn);
  return () => proposalListeners.delete(fn);
}
export function onRelayStatus(fn: (s: RelayStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** (Neu) starten bzw. stoppen – nach dem Speichern der Einstellungen und beim Start von CUONG OS. */
export async function restartRelayClient(api: ForgeApi): Promise<void> {
  const my = ++generation;
  // Die offene lange Abfrage der vorigen Verbindung läuft aus: Holt sie noch einen Auftrag, wird er mit den neuen Einstellungen
  // ausgeführt und beantwortet, danach endet sie. Abbrechen würde einen Auftrag verlieren, den das Relay ihr schon gegeben hat.
  const ctrl = new AbortController();
  const previous = abort;
  abort = ctrl;
  const s = await api.restApiSettings();
  if (my !== generation) return;
  if (!s.enabled || !s.token) {
    previous?.abort();
    return void set({ state: 'aus', detail: '' });
  }
  set({ state: 'verbinde', detail: s.url });
  // Nur die aktuelle Verbindung bestimmt den angezeigten Zustand
  const show = (x: Partial<RelayStatus>) => my === generation && set(x);
  const headers = { authorization: `Bearer ${s.token}` };
  let wait = 0;
  let greeted = false;
  while (my === generation) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (my !== generation) return;
    let res: Response;
    try {
      // Erst kurzer Gruß (Erreichbarkeit und Schlüssel sofort bestätigt), dann lange Abfragen nach Aufträgen
      res = await fetch(`${s.url}/_forge/${greeted ? 'next' : 'hello'}`, { headers, cache: 'no-store', credentials: 'omit', signal: ctrl.signal });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      greeted = false;
      show({ state: 'getrennt', detail: __('Relay unter {url} nicht erreichbar – läuft es? ({message})', { url: s.url, message: (e as Error).message }) });
      wait = Math.min(wait ? wait * 2 : 1000, 15_000);
      continue;
    }
    if (res.status === 401) {
      show({ state: 'getrennt', detail: __('Zugangsschlüssel passt nicht zum Relay') });
      wait = 15_000;
      continue;
    }
    wait = 0;
    show({ state: 'verbunden', detail: s.url });
    if (!greeted) {
      greeted = true;
      continue;
    }
    if (res.status !== 200) continue;
    let job: { id: string; call: unknown };
    try {
      job = (await res.json()) as { id: string; call: unknown };
    } catch {
      if (ctrl.signal.aborted) return;
      continue;
    }
    const r = await runCall(api, job.call);
    const body = r.ok ? { id: job.id, ok: true, value: r.value } : { id: job.id, ok: false, error: { code: r.error.code, message: r.error.message } };
    try {
      await fetch(`${s.url}/_forge/result`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit' });
      set({ handled: status.handled + 1 });
      const p = r.ok ? (r.value as { proposal?: { status?: string; agent?: string; tableName?: string; method?: string } } | null)?.proposal : undefined;
      if (p?.status === 'pending') for (const l of proposalListeners) l({ agent: p.agent ?? 'relay', tableName: p.tableName ?? '', method: p.method ?? '' });
    } catch {
      /* Relay weg – die nächste Abfrage meldet es */
    }
  }
  // Ältere Verbindung: ihren letzten Auftrag hat sie oben noch erledigt
}

/** MCP-Werkzeuge für App-Entwürfe (ADR-0079) prüfen nur im Kern und berühren keine Daten; alles andere geht an den Dienst. */
async function runCall(api: ForgeApi, call: unknown): ReturnType<ForgeApi['apiBridge']> {
  const c = call && typeof call === 'object' ? (call as { method?: unknown; draft?: unknown; app?: unknown; agent?: unknown; reason?: unknown }) : {};
  const who = { ...(typeof c.agent === 'string' ? { agent: c.agent } : {}), ...(typeof c.reason === 'string' ? { reason: c.reason } : {}) };
  const nowIso = () => new Date().toISOString();
  if (c.method === 'draft_guide') return { ok: true, value: aiDraftGuide() };
  // Ergänzung einer bestehenden App (ADR-0081): Freigabe prüft der Dienst, gebaut wird im Kern auf der aktiven Definition
  if (c.method === 'app_structure' || ((c.method === 'draft_check' || c.method === 'draft_propose') && typeof c.app === 'string' && c.app)) {
    const base = await api.aiExtensionBase(String(c.app ?? ''));
    if (!base.ok) return base;
    if (c.method === 'app_structure') return { ok: true, value: aiAppStructure(base.value.definition) };
    if (c.method === 'draft_check') return checkAiDraft(c.draft, { base: startDraft(base.value.definition, { nowIso }), nowIso });
    const built = aiExtensionProposal(c.draft, base.value.definition, { nowIso });
    if (!built.ok) return built;
    return api.proposeAiAppExtension({ appId: base.value.appId, definition: built.value.definition, summary: built.value.inhalt, ...who });
  }
  if (c.method === 'draft_check') return checkAiDraft(c.draft);
  if (c.method === 'draft_propose') {
    const takenKeys = new Set((await api.listApps()).map((a) => a.key));
    const built = aiDraftProposal(c.draft, { takenKeys, nowIso });
    if (!built.ok) return built;
    return api.proposeAiApp({ definition: built.value.definition, summary: built.value.inhalt, ...who });
  }
  return api.apiBridge(call);
}

export function stopRelayClient(): void {
  generation++;
  abort?.abort();
  set({ state: 'aus', detail: '' });
}
