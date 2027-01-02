/**
 * Integrationen (Stufe R1, ADR-0046): Netz-Freigaben und REST-Verbindungen zu fremden Diensten.
 * Freigaben wirken über die Netzwerkregel (CSP), die das Boot-Skript beim Laden setzt – Änderungen also nach dem Neuladen.
 */
import { NETWORK_ALLOW_KEY, type Connection } from '@forge/app-service';
import type { AppDefinition } from '@forge/definition';
import type { ForgeApi, ImportSummary } from '../worker/protocol.ts';
import type { AgentProposal } from '@forge/app-service';
import { button, confirmBox, el, toast } from './dom.ts';
import { onRelayStatus, relayStatus, restartRelayClient, type RelayStatus } from './rest-api.ts';
import { __ } from './i18n.ts';
import { renderLocalAiPanel } from './local-ai.ts';
import { renderApplePanel } from './apple.ts';
import { pageHead } from './motif.ts';
import { SERVER_MODE } from './server.ts';

/** Freigaben für das Boot-Skript im localStorage ablegen; true = geändert (Neuladen nötig). */
export function mirrorNetworkAllow(list: string[]): boolean {
  try {
    const next = JSON.stringify(list);
    if (localStorage.getItem(NETWORK_ALLOW_KEY) === next) return false;
    localStorage.setItem(NETWORK_ALLOW_KEY, next);
    return true;
  } catch {
    return false;
  }
}

/** Freigaben, die die geladene Seite tatsächlich erlaubt (aus der Netzwerkregel). */
export function effectiveConnectSrc(): string[] {
  const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '';
  const m = /connect-src ([^;]+)/.exec(csp);
  return m ? m[1]!.trim().split(/\s+/).filter((x) => x !== "'none'" && !(SERVER_MODE && x === location.origin)) : [];
}

function reloadHint(): HTMLElement {
  const box = el('div', 'notice-box');
  box.dataset.role = 'reload-hint';
  box.append(el('p', undefined, __('Geänderte Freigaben gelten nach dem Neuladen von CUONG OS.')), button(__('Jetzt neu laden'), 'primary small', () => location.reload()));
  return box;
}

export async function renderIntegrationsPage(root: HTMLElement, api: ForgeApi, onUndo: (txId: string) => Promise<void>, onApps: () => void): Promise<void> {
  const head = pageHead('page-head');
  head.append(el('p', 'eyebrow', __('System')), el('h1', 'page-title', __('Integrationen')), el('p', 'muted', __('Verbindungen zu REST-Diensten. CUONG OS greift nur auf ausdrücklich freigegebene Adressen zu – alles andere bleibt blockiert.')));
  const allowPanel = el('section', 'data-panel');
  allowPanel.dataset.role = 'network-allow';
  const connPanel = el('section', 'data-panel');
  connPanel.dataset.role = 'connections';
  const apiPanel = el('section', 'data-panel');
  apiPanel.dataset.role = 'rest-api';
  const aiPanel = el('section', 'data-panel');
  aiPanel.dataset.role = 'local-ai';
  const applePanel = el('section', 'data-panel');
  applePanel.dataset.role = 'apple';
  root.replaceChildren(head, allowPanel, applePanel, connPanel, aiPanel, apiPanel);

  // ---------- Netz-Freigaben ----------
  async function renderAllow(): Promise<void> {
    const list = await api.networkAllow();
    const active = new Set(effectiveConnectSrc());
    allowPanel.replaceChildren(el('h2', undefined, __('Netz-Freigaben')), el('p', 'muted', __('Adressen, die CUONG OS abrufen darf – z. B. https://api.example.org oder http://localhost:1880 (Node-RED). „*“ als Port erlaubt jeden Port.')));
    const ul = el('ul', 'allow-list');
    for (const a of list) {
      const li = el('li');
      li.dataset.origin = a;
      li.append(el('code', undefined, a), el('span', `tag ${active.has(a) ? 'new' : 'warn'}`, active.has(a) ? __('aktiv') : __('nach Neuladen')));
      li.append(button(__('Entfernen'), 'ghost small', async () => save(list.filter((x) => x !== a))));
      ul.append(li);
    }
    if (!list.length) ul.append(el('li', 'muted', __('Keine – CUONG OS bleibt ganz ohne Netz.')));
    const row = el('form', 'inline-row allow-add');
    const input = el('input');
    input.type = 'text';
    input.placeholder = 'https://api.example.org';
    input.setAttribute('aria-label', __('Neue Freigabe'));
    const add = el('button', 'ghost', __('Freigeben'));
    add.type = 'submit';
    row.append(input, add);
    row.addEventListener('submit', (e) => {
      e.preventDefault();
      if (input.value.trim()) void save([...list, input.value.trim()]);
    });
    allowPanel.append(ul, row);
    if ([...list].some((a) => !active.has(a)) || [...active].some((a) => !list.includes(a))) allowPanel.append(reloadHint());
  }
  async function save(list: string[]): Promise<void> {
    const r = await api.setNetworkAllow(list);
    if (!r.ok) return void toast(r.error.message, 'bad');
    mirrorNetworkAllow(r.value);
    await renderAllow();
  }

  // ---------- Verbindungen ----------
  async function renderConnections(): Promise<void> {
    const list = await api.listConnections();
    const apps = await api.listApps();
    const defs = new Map<string, AppDefinition>();
    for (const a of apps) defs.set(a.id, await api.getDefinition(a.id));
    const targetName = (c: Connection) => {
      const d = defs.get(c.target.appId);
      return d ? `${d.app.name} · ${d.tables.find((t) => t.id === c.target.tableId)?.name ?? '?'}` : '?';
    };
    connPanel.replaceChildren(el('h2', undefined, __('Verbindungen (REST)')), el('p', 'muted', __('Eine Verbindung ruft JSON von einem Dienst ab und übernimmt es in eine Tabelle – mit Vorschau, wie beim Import.')));
    for (const c of list) {
      const card = el('article', 'conn-card');
      card.dataset.connectionId = c.id;
      const title = el('div', 'conn-title');
      title.append(el('strong', undefined, c.name), el('span', 'tag type', c.method));
      card.append(title, el('code', 'conn-url', c.url), el('p', 'meta', `→ ${targetName(c)} · ${c.mode === 'add' ? __('nur hinzufügen') : c.mode === 'sync' ? __('Abgleich') : __('hinzufügen und aktualisieren')}${c.path ? __(' · Liste unter „{path}“', { path: c.path }) : ''}`));
      const acts = el('div', 'diag-actions');
      const run = button(__('Abrufen …'), 'primary small', () => runDialog(c));
      run.dataset.role = 'connection-run';
      acts.append(
        run,
        button(__('Bearbeiten'), 'ghost small', () => editDialog(c, defs)),
        button(__('Löschen'), 'ghost small danger', async () => {
          if (!(await confirmBox(__('Verbindung „{name}“ löschen?', { name: c.name }), __('Die abgerufenen Daten bleiben erhalten.'), __('Löschen')))) return;
          await api.deleteConnection(c.id);
          await renderConnections();
        }),
      );
      card.append(acts);
      connPanel.append(card);
    }
    const addBtn = button(__('+ Verbindung'), 'ghost', () => editDialog(null, defs));
    addBtn.dataset.role = 'connection-add';
    connPanel.append(addBtn);
  }

  function editDialog(c: Connection | null, defs: Map<string, AppDefinition>): void {
    const d = el('dialog', 'sheet');
    d.dataset.role = 'connection-dialog';
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    const form = el('form', 'form');
    form.noValidate = true;
    const field = (label: string, input: HTMLElement, help?: string) => {
      const w = el('label', 'field');
      w.append(el('span', 'field-label', label), input);
      if (help) w.append(el('p', 'field-help', help));
      return w;
    };
    const text = (v: string, ph = '') => {
      const i = el('input');
      i.type = 'text';
      i.value = v;
      i.placeholder = ph;
      return i;
    };
    const name = text(c?.name ?? '', __('z. B. Wechselkurse'));
    name.setAttribute('aria-label', __('Name'));
    const method = el('select');
    method.setAttribute('aria-label', __('Methode'));
    for (const m of ['GET', 'POST']) method.append(Object.assign(el('option', undefined, m), { value: m }));
    method.value = c?.method ?? 'GET';
    const url = text(c?.url ?? '', 'https://api.example.org/items');
    url.setAttribute('aria-label', __('Adresse'));
    const headers = el('textarea');
    headers.rows = 2;
    headers.setAttribute('aria-label', __('Kopfzeilen'));
    headers.placeholder = 'Authorization: Bearer …';
    headers.value = (c?.headers ?? []).map((h) => `${h.name}: ${h.value}`).join('\n');
    const body = el('textarea');
    body.rows = 3;
    body.setAttribute('aria-label', __('Inhalt (POST)'));
    body.value = c?.body ?? '';
    const path = text(c?.path ?? '', __('z. B. data.items (leer = ganze Antwort)'));
    path.setAttribute('aria-label', __('Pfad zur Liste'));
    const pathList = el('datalist');
    pathList.id = `paths-${Math.random().toString(36).slice(2)}`;
    path.setAttribute('list', pathList.id);
    const tableSel = el('select');
    tableSel.setAttribute('aria-label', __('Zieltabelle'));
    for (const [appId, def] of defs)
      for (const t of def.tables.filter((x) => !x.archived)) tableSel.append(Object.assign(el('option', undefined, `${def.app.name} · ${t.name}`), { value: `${appId}|${t.id}` }));
    if (c) tableSel.value = `${c.target.appId}|${c.target.tableId}`;
    const mode = el('select');
    mode.setAttribute('aria-label', __('Modus'));
    for (const [v, l] of [['add', __('Nur hinzufügen')], ['upsert', __('Hinzufügen und aktualisieren')], ['sync', __('Abgleich (fehlende in den Papierkorb)')]]) mode.append(Object.assign(el('option', undefined, l), { value: v }));
    mode.value = c?.mode ?? 'upsert';
    const match = el('select');
    match.setAttribute('aria-label', __('Zuordnung'));
    const mapping = el('textarea');
    mapping.rows = 4;
    mapping.setAttribute('aria-label', __('Feldzuordnung'));
    mapping.placeholder = 'Kennzeichen = plate\nHersteller = vehicle.make';
    mapping.value = (c?.mapping ?? []).map((m) => `${m.field} = ${m.path}`).join('\n');
    const fieldsHint = el('p', 'field-help');
    const fillMatch = () => {
      const [appId, tableId] = tableSel.value.split('|');
      const t = defs.get(appId!)?.tables.find((x) => x.id === tableId);
      match.replaceChildren(Object.assign(el('option', undefined, __('neue Einträge, ohne Zuordnung (ID)')), { value: 'id' }));
      for (const f of t?.fields.filter((x) => !x.archived && ['text', 'email', 'url', 'integer', 'phone', 'date'].includes(x.type)) ?? []) match.append(Object.assign(el('option', undefined, __('über „{field}“', { field: f.label })), { value: f.key }));
      match.value = c && c.target.tableId === tableId ? c.match : (t?.fields.find((f) => f.id === t.primaryFieldId)?.key ?? 'id');
      fieldsHint.textContent = __('Felder der Tabelle: {list}', { list: t?.fields.filter((f) => !f.archived).map((f) => f.key).join(', ') ?? '' });
    };
    tableSel.addEventListener('change', fillMatch);
    fillMatch();
    const probeOut = el('div', 'probe-out');
    probeOut.dataset.role = 'probe-result';
    const value = (): Record<string, unknown> => {
      const [appId, tableId] = tableSel.value.split('|');
      return {
        ...(c ? { id: c.id } : {}),
        name: name.value,
        method: method.value,
        url: url.value.trim(),
        headers: headers.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => ({ name: l.slice(0, l.indexOf(':')).trim(), value: l.slice(l.indexOf(':') + 1).trim() })),
        body: body.value,
        path: path.value.trim(),
        target: { appId, tableId },
        mapping: mapping.value.split('\n').map((l) => l.trim()).filter((l) => l.includes('=')).map((l) => ({ field: l.slice(0, l.indexOf('=')).trim(), path: l.slice(l.indexOf('=') + 1).trim() })),
        mode: mode.value,
        match: match.value,
      };
    };
    const probe = button(__('Testen'), 'ghost', async () => {
      probeOut.replaceChildren(el('p', 'meta', __('Rufe ab …')));
      const r = await api.probeConnection(value());
      if (!r.ok) return void probeOut.replaceChildren(el('p', 'form-error', r.error.message));
      pathList.replaceChildren(...r.value.listPaths.map((p) => Object.assign(el('option'), { value: p })));
      probeOut.replaceChildren(el('p', 'meta', (r.value.count === 1 ? __('Antwort {status} · 1 Element', { status: r.value.status }) : __('Antwort {status} · {n} Elemente', { status: r.value.status, n: r.value.count })) + (r.value.listPaths.length ? __(' · Listen: {list}', { list: r.value.listPaths.map((p) => p || __('(ganze Antwort)')).join(', ') }) : '')), el('p', 'meta', __('Felder: {list}', { list: r.value.fields.join(', ') || '–' })));
    });
    probe.dataset.role = 'connection-probe';
    const actions = el('div', 'form-actions');
    const save = el('button', 'primary', __('Speichern'));
    save.type = 'submit';
    actions.append(probe, el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => d.close()), save);
    const grid = el('div', 'form-grid');
    grid.append(field(__('Name'), name), field(__('Methode'), method), Object.assign(field(__('Adresse'), url, __('Muss unter „Netz-Freigaben“ stehen.')), { className: 'field wide' }), Object.assign(field(__('Kopfzeilen (eine je Zeile)'), headers, __('Liegen im Arbeitsbereich und damit auch in Backups – für Schlüssel ein verschlüsseltes Backup verwenden.')), { className: 'field wide' }), Object.assign(field(__('Inhalt (nur POST)'), body), { className: 'field wide' }), field(__('Pfad zur Liste'), path), field(__('Zieltabelle'), tableSel), field(__('Modus'), mode), field(__('Zuordnung vorhandener Einträge'), match), Object.assign(field(__('Feldzuordnung (Feld = Pfad; leer = gleichnamige Schlüssel)'), mapping), { className: 'field wide' }));
    grid.append(fieldsHint, pathList);
    form.append(el('h2', undefined, c ? __('Verbindung „{name}“', { name: c.name }) : __('Neue Verbindung')), grid, probeOut, actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api.saveConnection(value());
      if (!r.ok) return void toast(r.error.message, 'bad');
      d.close();
      toast(__('Verbindung „{name}“ gespeichert', { name: r.value.name }));
      await renderConnections();
    });
    d.append(form);
    d.showModal();
  }

  async function runDialog(c: Connection): Promise<void> {
    const pre = await api.runConnection(c.id, { dryRun: true });
    if (!pre.ok) return void toast(pre.error.message, 'bad');
    const d = el('dialog', 'sheet');
    d.dataset.role = 'connection-run-dialog';
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    const form = el('form', 'form');
    form.append(el('h2', undefined, __('Abrufen: {name}', { name: c.name })), el('p', 'meta', (pre.value.fetched === 1 ? __('1 Element empfangen.') : __('{n} Elemente empfangen.', { n: pre.value.fetched }))), summary(pre.value));
    const errors = pre.value.tables.reduce((n, t) => n + t.errors.length, 0);
    const removes = pre.value.tables.reduce((n, t) => n + t.remove, 0);
    const confirmLab = el('label', 'check');
    const confirm = el('input');
    confirm.type = 'checkbox';
    confirmLab.append(confirm, el('span', 'field-label', (removes === 1 ? __('Ich bestätige: 1 Eintrag geht in den Papierkorb') : __('Ich bestätige: {n} Einträge gehen in den Papierkorb', { n: removes }))));
    if (removes) form.append(confirmLab);
    const actions = el('div', 'form-actions');
    const go = el('button', 'primary', __('Übernehmen'));
    go.type = 'submit';
    go.disabled = errors > 0;
    actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => d.close()), go);
    form.append(actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (removes && !confirm.checked) return void toast(__('Bitte das Verschieben in den Papierkorb bestätigen'), 'bad');
      const r = await api.runConnection(c.id, removes ? { confirmRemove: true } : {});
      if (!r.ok) return void toast(r.error.message, 'bad');
      d.close();
      const t = r.value.tables.reduce((a, x) => ({ c: a.c + x.create, u: a.u + x.update, r: a.r + x.remove }), { c: 0, u: 0, r: 0 });
      const txId = r.value.txId;
      toast(__('Übernommen: {c} neu, {u} geändert', { c: t.c, u: t.u }) + (t.r ? __(', {n} in den Papierkorb', { n: t.r }) : ''), 'ok', txId ? { label: __('Rückgängig'), run: () => onUndo(txId) } : undefined);
    });
    d.append(form);
    d.showModal();
  }

  // ---------- Eigene REST-API über das lokale Relay (Stufe R2) ----------
  async function renderApi(): Promise<void> {
    const s = await api.restApiSettings();
    const apps = await api.listApps();
    apiPanel.replaceChildren(
      el('h2', undefined, __('REST-API (für andere Programme)')),
      el('p', 'muted', __('Node-RED, Skripte oder Excel lesen und schreiben freigegebene Tabellen über das lokale CUONG-OS-Relay – solange CUONG OS geöffnet ist. Relay starten: „node cuong-os-relay.mjs“ (liegt neben cuong-os.html), dann Adresse und Zugangsschlüssel hier eintragen.')),
      el('p', 'muted', __('KI-Agenten auf diesem Rechner lesen die Beschreibung der Schnittstelle unter /api/openapi.json und nennen sich mit der Kopfzeile „X-Agent“. Mit „Ändern als Vorschlag“ landet jede Änderung erst unten unter „Vorschläge von Agenten“ und wird nur nach deiner Freigabe ausgeführt.')),
    );
    const st = el('p', 'relay-status');
    st.dataset.role = 'relay-status';
    const paint = (r: RelayStatus) => {
      st.className = `relay-status s-${r.state}`;
      st.textContent = r.state === 'aus' ? __('Aus') : r.state === 'verbinde' ? __('Verbinde mit {url} …', { url: r.detail ?? '' }) : r.state === 'verbunden' ? (r.handled === 1 ? __('Verbunden mit {url} · 1 Anfrage beantwortet', { url: r.detail ?? '' }) : __('Verbunden mit {url} · {n} Anfragen beantwortet', { url: r.detail ?? '', n: r.handled ?? 0 })) : __('Getrennt – {detail}', { detail: r.detail ?? '' });
    };
    paint(relayStatus());
    const off = onRelayStatus((r) => (st.isConnected ? paint(r) : off()));
    const form = el('form', 'rest-form');
    const url = Object.assign(el('input'), { type: 'text', value: s.url });
    url.setAttribute('aria-label', __('Adresse des Relays'));
    const token = Object.assign(el('input'), { type: 'password', value: s.token, autocomplete: 'off' });
    token.setAttribute('aria-label', __('Zugangsschlüssel'));
    const enabled = Object.assign(el('input'), { type: 'checkbox', checked: s.enabled });
    enabled.setAttribute('aria-label', 'REST-API eingeschaltet');
    const labeled = (label: string, input: HTMLElement) => {
      const w = el('label', 'field');
      w.append(el('span', 'field-label', label), input);
      return w;
    };
    const on = el('label', 'check');
    on.append(enabled, el('span', 'field-label', __('Eingeschaltet (mit dem Relay verbinden)')));
    // ADR-0080: neue Apps als Vorschlag (über MCP) – ab Werk aus
    const appDrafts = Object.assign(el('input'), { type: 'checkbox', checked: s.appDrafts === true });
    appDrafts.setAttribute('aria-label', __('KI darf neue Apps vorschlagen'));
    const drafts = el('label', 'check');
    drafts.append(appDrafts, el('span', 'field-label', __('KI darf neue Apps vorschlagen (über MCP; angelegt erst nach deiner Freigabe)')));
    const grid = el('div', 'form-grid');
    grid.append(labeled(__('Adresse des Relays'), url), labeled(__('Zugangsschlüssel'), token));
    // Freigaben je Tabelle (wie „Datenzugriff“ bei HTML-Apps)
    const grants = el('fieldset', 'form-section');
    grants.append(el('legend', undefined, __('Freigaben')));
    const sels: { appId: string; tableId: string; sel: HTMLSelectElement }[] = [];
    for (const a of apps) {
      const def = await api.getDefinition(a.id);
      for (const t of def.tables.filter((x) => !x.archived)) {
        const row = el('label', 'grant-row');
        const sel = el('select');
        sel.setAttribute('aria-label', __('API-Zugriff auf {app} · {table}', { app: a.name, table: t.name }));
        for (const [v, l] of [['', __('Kein Zugriff')], ['read', __('Lesen')], ['propose', __('Lesen, Ändern als Vorschlag')], ['write', __('Lesen und schreiben')]] as const) sel.append(Object.assign(el('option', undefined, l), { value: v }));
        sel.value = s.grants.find((g) => g.tableId === t.id)?.mode ?? '';
        row.append(el('span', undefined, `${a.name} · ${t.name} (/api/${t.key})`), sel);
        grants.append(row);
        sels.push({ appId: a.id, tableId: t.id, sel });
      }
    }
    const save = el('button', 'primary', __('Speichern'));
    save.type = 'submit';
    save.dataset.role = 'rest-api-save';
    form.append(grid, on, drafts, grants, save);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api.setRestApiSettings({ url: url.value.trim(), token: token.value.trim(), enabled: enabled.checked, appDrafts: appDrafts.checked, grants: sels.filter((x) => x.sel.value).map((x) => ({ appId: x.appId, tableId: x.tableId, mode: x.sel.value as 'read' | 'propose' | 'write' })) });
      if (!r.ok) return void toast(r.error.message, 'bad');
      toast(r.value.enabled ? __('REST-API gespeichert – verbinde mit dem Relay') : 'REST-API ausgeschaltet');
      void restartRelayClient(api);
    });
    apiPanel.append(st, form, await proposalsPanel());
  }

  // ---------- Vorschläge von Agenten (ADR-0060) ----------
  async function proposalsPanel(): Promise<HTMLElement> {
    const box = el('section', 'proposals');
    box.dataset.role = 'agent-proposals';
    const all = await api.listProposals();
    const pending = all.filter((p) => p.status === 'pending');
    box.append(el('h3', undefined, (pending.length ? __('Vorschläge von Agenten ({n} offen)', { n: pending.length }) : __('Vorschläge von Agenten'))));
    if (!all.length) box.append(el('p', 'meta', __('Noch keine Vorschläge. Gib eine Tabelle mit „Lesen, Ändern als Vorschlag“ frei – Änderungen eines Agenten erscheinen dann hier.')));
    const verb = { create: __('anlegen'), update: __('ändern'), remove: __('in den Papierkorb legen'), app: __('anlegen'), extend: __('ergänzen') };
    const artText: Record<string, string> = { table: __('Tabelle'), field: __('Feld'), relation: __('Verknüpfung'), view: __('Ansicht'), automation: __('Automation'), dashboard: __('Dashboard') };
    const summaryList = (items: NonNullable<AgentProposal['summary']>) => {
      const ul = el('ul', 'proposal-app');
      for (const i of items.slice(0, 200)) {
        const li = el('li', i.hinweis ? 'risk' : undefined);
        li.append(el('span', 'tag', artText[i.art] ?? i.art), document.createTextNode(` ${i.name}${i.detail ? ` – ${i.detail}` : ''}`));
        if (i.hinweis) li.append(el('strong', 'proposal-risk', ` ${i.hinweis}`));
        ul.append(li);
      }
      return ul;
    };
    const statusText = { pending: __('offen'), approved: __('freigegeben'), rejected: __('abgelehnt'), failed: __('fehlgeschlagen') };
    const valuesList = (v: Record<string, unknown> | undefined) => {
      const dl = el('dl', 'proposal-values');
      for (const [k, x] of Object.entries(v ?? {})) dl.append(el('dt', undefined, k), el('dd', undefined, Array.isArray(x) ? x.join(', ') : x === null ? __('– leeren –') : String(x)));
      return dl;
    };
    for (const p of [...pending, ...all.filter((x) => x.status !== 'pending').slice(0, 10)]) {
      const card = el('article', `proposal s-${p.status}`);
      card.dataset.proposalId = p.id;
      const head = el('p', 'proposal-head');
      head.append(el('strong', undefined, `${p.agent}`), document.createTextNode(p.method === 'app' ? __(' möchte die App „{app}“ anlegen', { app: p.tableName }) : p.method === 'extend' ? __(' möchte die App „{app}“ ergänzen', { app: p.tableName }) : p.recordLabel ? __(' möchte in „{table}“ „{record}“ {action}', { table: p.tableName, record: p.recordLabel, action: verb[p.method] }) : __(' möchte in „{table}“ {action}', { table: p.tableName, action: verb[p.method] })), el('span', `tag`, statusText[p.status]));
      card.append(head, el('p', 'meta', new Date(p.createdAt).toLocaleString('de-DE')));
      if (p.reason) card.append(el('p', 'proposal-reason', __('Begründung: {text}', { text: p.reason })));
      if (p.method === 'app' || p.method === 'extend') card.append(summaryList(p.summary ?? []));
      else if (p.method !== 'remove') card.append(valuesList(p.values));
      if (p.message) card.append(el('p', 'meta', p.message));
      if (p.status === 'pending') {
        const row = el('div', 'row-actions');
        const yes = button(__('Freigeben'), 'primary small', async () => {
          const r = await api.decideProposal(p.id, 'approve');
          if (!r.ok) return void toast(r.error.message, 'bad');
          if (r.value.status === 'failed') toast(__('Nicht ausgeführt: {message}', { message: r.value.message ?? '' }), 'bad');
          else if (p.method === 'extend') toast(__('App „{app}“ ergänzt', { app: p.tableName }), 'ok');
          else if (p.method === 'app') toast(__('App „{app}“ angelegt – zu finden im Nexus', { app: p.tableName }), 'ok');
          else toast(__('Vorschlag ausgeführt'), 'ok', r.value.txId ? { label: __('Rückgängig'), run: async () => { const u = await api.undo(r.value.txId!); toast(u.ok ? __('Rückgängig gemacht') : u.error.message, u.ok ? 'ok' : 'bad'); } } : undefined);
          box.replaceWith(await proposalsPanel());
        });
        yes.dataset.role = 'proposal-approve';
        const no = button(__('Ablehnen'), 'ghost small', async () => {
          const r = await api.decideProposal(p.id, 'reject');
          if (!r.ok) return void toast(r.error.message, 'bad');
          toast(__('Vorschlag abgelehnt'));
          box.replaceWith(await proposalsPanel());
        });
        no.dataset.role = 'proposal-reject';
        row.append(yes, no);
        card.append(row);
      }
      box.append(card);
    }
    return box;
  }

  await renderAllow();
  await renderConnections();
  await renderApplePanel(applePanel, api, onApps);
  await renderLocalAiPanel(aiPanel, api);
  await renderApi();
}

/** Vorschau einer Übernahme (wie beim Import). */
function summary(s: ImportSummary): HTMLElement {
  const box = el('div', 'import-preview');
  box.dataset.role = 'connection-preview';
  const tbl = el('table', 'kv import-summary');
  const head = el('tr');
  for (const h of [__('Tabelle'), __('neu'), __('geändert'), __('unverändert'), __('übersprungen'), __('Papierkorb'), __('Fehler')]) head.append(el('th', undefined, h));
  tbl.append(head);
  for (const t of s.tables) {
    const tr = el('tr');
    for (const v of [t.name, t.create, t.update, t.unchanged, t.skipped, t.remove, t.errors.length]) tr.append(el('td', undefined, String(v)));
    tbl.append(tr);
  }
  box.append(tbl);
  const errs = s.tables.flatMap((t) => t.errors.map((e) => __('Element {row}: {message}', { row: e.row || '–', message: e.message })));
  if (errs.length) {
    const ul = el('ul', 'import-errors');
    for (const e of errs.slice(0, 20)) ul.append(el('li', undefined, e));
    box.append(el('p', 'form-error', __('Mit Fehlern wird nichts übernommen – Zuordnung oder Daten prüfen:')), ul);
  }
  return box;
}
