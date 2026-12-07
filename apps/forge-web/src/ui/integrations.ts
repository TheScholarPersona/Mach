/**
 * Integrationen (Stufe R1, ADR-0046): Netz-Freigaben und REST-Verbindungen zu fremden Diensten.
 * Freigaben wirken über die Netzwerkregel (CSP), die das Boot-Skript beim Laden setzt – Änderungen also nach dem Neuladen.
 */
import { NETWORK_ALLOW_KEY, type Connection } from '@forge/app-service';
import type { AppDefinition } from '@forge/definition';
import type { ForgeApi, ImportSummary } from '../worker/protocol.ts';
import { button, confirmBox, el, toast } from './dom.ts';
import { onRelayStatus, relayStatus, restartRelayClient, type RelayStatus } from './rest-api.ts';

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
  return m ? m[1]!.trim().split(/\s+/).filter((x) => x !== "'none'") : [];
}

function reloadHint(): HTMLElement {
  const box = el('div', 'notice-box');
  box.dataset.role = 'reload-hint';
  box.append(el('p', undefined, 'Geänderte Freigaben gelten nach dem Neuladen von CUONG OS.'), button('Jetzt neu laden', 'primary small', () => location.reload()));
  return box;
}

export async function renderIntegrationsPage(root: HTMLElement, api: ForgeApi, onUndo: (txId: string) => Promise<void>): Promise<void> {
  const head = el('header', 'page-head');
  head.append(el('p', 'eyebrow', 'System'), el('h1', 'page-title', 'Integrationen'), el('p', 'muted', 'Verbindungen zu REST-Diensten. CUONG OS greift nur auf ausdrücklich freigegebene Adressen zu – alles andere bleibt blockiert.'));
  const allowPanel = el('section', 'data-panel');
  allowPanel.dataset.role = 'network-allow';
  const connPanel = el('section', 'data-panel');
  connPanel.dataset.role = 'connections';
  const apiPanel = el('section', 'data-panel');
  apiPanel.dataset.role = 'rest-api';
  root.replaceChildren(head, allowPanel, connPanel, apiPanel);

  // ---------- Netz-Freigaben ----------
  async function renderAllow(): Promise<void> {
    const list = await api.networkAllow();
    const active = new Set(effectiveConnectSrc());
    allowPanel.replaceChildren(el('h2', undefined, 'Netz-Freigaben'), el('p', 'muted', 'Adressen, die CUONG OS abrufen darf – z. B. https://api.example.org oder http://localhost:1880 (Node-RED). „*“ als Port erlaubt jeden Port.'));
    const ul = el('ul', 'allow-list');
    for (const a of list) {
      const li = el('li');
      li.dataset.origin = a;
      li.append(el('code', undefined, a), el('span', `tag ${active.has(a) ? 'new' : 'warn'}`, active.has(a) ? 'aktiv' : 'nach Neuladen'));
      li.append(button('Entfernen', 'ghost small', async () => save(list.filter((x) => x !== a))));
      ul.append(li);
    }
    if (!list.length) ul.append(el('li', 'muted', 'Keine – CUONG OS bleibt ganz ohne Netz.'));
    const row = el('form', 'inline-row allow-add');
    const input = el('input');
    input.type = 'text';
    input.placeholder = 'https://api.example.org';
    input.setAttribute('aria-label', 'Neue Freigabe');
    const add = el('button', 'ghost', 'Freigeben');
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
    connPanel.replaceChildren(el('h2', undefined, 'Verbindungen (REST)'), el('p', 'muted', 'Eine Verbindung ruft JSON von einem Dienst ab und übernimmt es in eine Tabelle – mit Vorschau, wie beim Import.'));
    for (const c of list) {
      const card = el('article', 'conn-card');
      card.dataset.connectionId = c.id;
      const title = el('div', 'conn-title');
      title.append(el('strong', undefined, c.name), el('span', 'tag type', c.method));
      card.append(title, el('code', 'conn-url', c.url), el('p', 'meta', `→ ${targetName(c)} · ${c.mode === 'add' ? 'nur hinzufügen' : c.mode === 'sync' ? 'Abgleich' : 'hinzufügen und aktualisieren'}${c.path ? ` · Liste unter „${c.path}“` : ''}`));
      const acts = el('div', 'diag-actions');
      const run = button('Abrufen …', 'primary small', () => runDialog(c));
      run.dataset.role = 'connection-run';
      acts.append(
        run,
        button('Bearbeiten', 'ghost small', () => editDialog(c, defs)),
        button('Löschen', 'ghost small danger', async () => {
          if (!(await confirmBox(`Verbindung „${c.name}“ löschen?`, 'Die abgerufenen Daten bleiben erhalten.', 'Löschen'))) return;
          await api.deleteConnection(c.id);
          await renderConnections();
        }),
      );
      card.append(acts);
      connPanel.append(card);
    }
    const addBtn = button('+ Verbindung', 'ghost', () => editDialog(null, defs));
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
    const name = text(c?.name ?? '', 'z. B. Wechselkurse');
    name.setAttribute('aria-label', 'Name');
    const method = el('select');
    method.setAttribute('aria-label', 'Methode');
    for (const m of ['GET', 'POST']) method.append(Object.assign(el('option', undefined, m), { value: m }));
    method.value = c?.method ?? 'GET';
    const url = text(c?.url ?? '', 'https://api.example.org/items');
    url.setAttribute('aria-label', 'Adresse');
    const headers = el('textarea');
    headers.rows = 2;
    headers.setAttribute('aria-label', 'Kopfzeilen');
    headers.placeholder = 'Authorization: Bearer …';
    headers.value = (c?.headers ?? []).map((h) => `${h.name}: ${h.value}`).join('\n');
    const body = el('textarea');
    body.rows = 3;
    body.setAttribute('aria-label', 'Inhalt (POST)');
    body.value = c?.body ?? '';
    const path = text(c?.path ?? '', 'z. B. data.items (leer = ganze Antwort)');
    path.setAttribute('aria-label', 'Pfad zur Liste');
    const pathList = el('datalist');
    pathList.id = `paths-${Math.random().toString(36).slice(2)}`;
    path.setAttribute('list', pathList.id);
    const tableSel = el('select');
    tableSel.setAttribute('aria-label', 'Zieltabelle');
    for (const [appId, def] of defs)
      for (const t of def.tables.filter((x) => !x.archived)) tableSel.append(Object.assign(el('option', undefined, `${def.app.name} · ${t.name}`), { value: `${appId}|${t.id}` }));
    if (c) tableSel.value = `${c.target.appId}|${c.target.tableId}`;
    const mode = el('select');
    mode.setAttribute('aria-label', 'Modus');
    for (const [v, l] of [['add', 'Nur hinzufügen'], ['upsert', 'Hinzufügen und aktualisieren'], ['sync', 'Abgleich (fehlende in den Papierkorb)']]) mode.append(Object.assign(el('option', undefined, l), { value: v }));
    mode.value = c?.mode ?? 'upsert';
    const match = el('select');
    match.setAttribute('aria-label', 'Zuordnung');
    const mapping = el('textarea');
    mapping.rows = 4;
    mapping.setAttribute('aria-label', 'Feldzuordnung');
    mapping.placeholder = 'Kennzeichen = plate\nHersteller = vehicle.make';
    mapping.value = (c?.mapping ?? []).map((m) => `${m.field} = ${m.path}`).join('\n');
    const fieldsHint = el('p', 'field-help');
    const fillMatch = () => {
      const [appId, tableId] = tableSel.value.split('|');
      const t = defs.get(appId!)?.tables.find((x) => x.id === tableId);
      match.replaceChildren(Object.assign(el('option', undefined, 'neue Einträge, ohne Zuordnung (ID)'), { value: 'id' }));
      for (const f of t?.fields.filter((x) => !x.archived && ['text', 'email', 'url', 'integer', 'phone', 'date'].includes(x.type)) ?? []) match.append(Object.assign(el('option', undefined, `über „${f.label}“`), { value: f.key }));
      match.value = c && c.target.tableId === tableId ? c.match : (t?.fields.find((f) => f.id === t.primaryFieldId)?.key ?? 'id');
      fieldsHint.textContent = `Felder der Tabelle: ${t?.fields.filter((f) => !f.archived).map((f) => f.key).join(', ') ?? ''}`;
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
    const probe = button('Testen', 'ghost', async () => {
      probeOut.replaceChildren(el('p', 'meta', 'Rufe ab …'));
      const r = await api.probeConnection(value());
      if (!r.ok) return void probeOut.replaceChildren(el('p', 'form-error', r.error.message));
      pathList.replaceChildren(...r.value.listPaths.map((p) => Object.assign(el('option'), { value: p })));
      probeOut.replaceChildren(el('p', 'meta', `Antwort ${r.value.status} · ${r.value.count} ${r.value.count === 1 ? 'Element' : 'Elemente'}${r.value.listPaths.length ? ` · Listen: ${r.value.listPaths.map((p) => p || '(ganze Antwort)').join(', ')}` : ''}`), el('p', 'meta', `Felder: ${r.value.fields.join(', ') || '–'}`));
    });
    probe.dataset.role = 'connection-probe';
    const actions = el('div', 'form-actions');
    const save = el('button', 'primary', 'Speichern');
    save.type = 'submit';
    actions.append(probe, el('span', 'spacer'), button('Abbrechen', 'ghost', () => d.close()), save);
    const grid = el('div', 'form-grid');
    grid.append(field('Name', name), field('Methode', method), Object.assign(field('Adresse', url, 'Muss unter „Netz-Freigaben“ stehen.'), { className: 'field wide' }), Object.assign(field('Kopfzeilen (eine je Zeile)', headers, 'Liegen im Arbeitsbereich und damit auch in Backups – für Schlüssel ein verschlüsseltes Backup verwenden.'), { className: 'field wide' }), Object.assign(field('Inhalt (nur POST)', body), { className: 'field wide' }), field('Pfad zur Liste', path), field('Zieltabelle', tableSel), field('Modus', mode), field('Zuordnung vorhandener Einträge', match), Object.assign(field('Feldzuordnung (Feld = Pfad; leer = gleichnamige Schlüssel)', mapping), { className: 'field wide' }));
    grid.append(fieldsHint, pathList);
    form.append(el('h2', undefined, c ? `Verbindung „${c.name}“` : 'Neue Verbindung'), grid, probeOut, actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api.saveConnection(value());
      if (!r.ok) return void toast(r.error.message, 'bad');
      d.close();
      toast(`Verbindung „${r.value.name}“ gespeichert`);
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
    form.append(el('h2', undefined, `Abrufen: ${c.name}`), el('p', 'meta', `${pre.value.fetched} ${pre.value.fetched === 1 ? 'Element' : 'Elemente'} empfangen.`), summary(pre.value));
    const errors = pre.value.tables.reduce((n, t) => n + t.errors.length, 0);
    const removes = pre.value.tables.reduce((n, t) => n + t.remove, 0);
    const confirmLab = el('label', 'check');
    const confirm = el('input');
    confirm.type = 'checkbox';
    confirmLab.append(confirm, el('span', 'field-label', `Ich bestätige: ${removes} ${removes === 1 ? 'Eintrag geht' : 'Einträge gehen'} in den Papierkorb`));
    if (removes) form.append(confirmLab);
    const actions = el('div', 'form-actions');
    const go = el('button', 'primary', 'Übernehmen');
    go.type = 'submit';
    go.disabled = errors > 0;
    actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => d.close()), go);
    form.append(actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (removes && !confirm.checked) return void toast('Bitte das Verschieben in den Papierkorb bestätigen', 'bad');
      const r = await api.runConnection(c.id, removes ? { confirmRemove: true } : {});
      if (!r.ok) return void toast(r.error.message, 'bad');
      d.close();
      const t = r.value.tables.reduce((a, x) => ({ c: a.c + x.create, u: a.u + x.update, r: a.r + x.remove }), { c: 0, u: 0, r: 0 });
      const txId = r.value.txId;
      toast(`Übernommen: ${t.c} neu, ${t.u} geändert${t.r ? `, ${t.r} in den Papierkorb` : ''}`, 'ok', txId ? { label: 'Rückgängig', run: () => onUndo(txId) } : undefined);
    });
    d.append(form);
    d.showModal();
  }

  // ---------- Eigene REST-API über das lokale Relay (Stufe R2) ----------
  async function renderApi(): Promise<void> {
    const s = await api.restApiSettings();
    const apps = await api.listApps();
    apiPanel.replaceChildren(
      el('h2', undefined, 'REST-API (für andere Programme)'),
      el('p', 'muted', 'Node-RED, Skripte oder Excel lesen und schreiben freigegebene Tabellen über das lokale CUONG-OS-Relay – solange CUONG OS geöffnet ist. Relay starten: „node cuong-os-relay.mjs“ (liegt neben cuong-os.html), dann Adresse und Zugangsschlüssel hier eintragen.'),
      el('p', 'muted', 'KI-Agenten auf diesem Rechner lesen die Beschreibung der Schnittstelle unter /api/openapi.json und nennen sich mit der Kopfzeile „X-Agent“. Mit „Ändern als Vorschlag“ landet jede Änderung erst unten unter „Vorschläge von Agenten“ und wird nur nach deiner Freigabe ausgeführt.'),
    );
    const st = el('p', 'relay-status');
    st.dataset.role = 'relay-status';
    const paint = (r: RelayStatus) => {
      st.className = `relay-status s-${r.state}`;
      st.textContent = r.state === 'aus' ? 'Aus' : r.state === 'verbinde' ? `Verbinde mit ${r.detail} …` : r.state === 'verbunden' ? `Verbunden mit ${r.detail} · ${r.handled} ${r.handled === 1 ? 'Anfrage' : 'Anfragen'} beantwortet` : `Getrennt – ${r.detail}`;
    };
    paint(relayStatus());
    const off = onRelayStatus((r) => (st.isConnected ? paint(r) : off()));
    const form = el('form', 'rest-form');
    const url = Object.assign(el('input'), { type: 'text', value: s.url });
    url.setAttribute('aria-label', 'Adresse des Relays');
    const token = Object.assign(el('input'), { type: 'password', value: s.token, autocomplete: 'off' });
    token.setAttribute('aria-label', 'Zugangsschlüssel');
    const enabled = Object.assign(el('input'), { type: 'checkbox', checked: s.enabled });
    enabled.setAttribute('aria-label', 'REST-API eingeschaltet');
    const labeled = (label: string, input: HTMLElement) => {
      const w = el('label', 'field');
      w.append(el('span', 'field-label', label), input);
      return w;
    };
    const on = el('label', 'check');
    on.append(enabled, el('span', 'field-label', 'Eingeschaltet (mit dem Relay verbinden)'));
    const grid = el('div', 'form-grid');
    grid.append(labeled('Adresse des Relays', url), labeled('Zugangsschlüssel', token));
    // Freigaben je Tabelle (wie „Datenzugriff“ bei HTML-Apps)
    const grants = el('fieldset', 'form-section');
    grants.append(el('legend', undefined, 'Freigaben'));
    const sels: { appId: string; tableId: string; sel: HTMLSelectElement }[] = [];
    for (const a of apps) {
      const def = await api.getDefinition(a.id);
      for (const t of def.tables.filter((x) => !x.archived)) {
        const row = el('label', 'grant-row');
        const sel = el('select');
        sel.setAttribute('aria-label', `API-Zugriff auf ${a.name} · ${t.name}`);
        for (const [v, l] of [['', 'Kein Zugriff'], ['read', 'Lesen'], ['propose', 'Lesen, Ändern als Vorschlag'], ['write', 'Lesen und schreiben']] as const) sel.append(Object.assign(el('option', undefined, l), { value: v }));
        sel.value = s.grants.find((g) => g.tableId === t.id)?.mode ?? '';
        row.append(el('span', undefined, `${a.name} · ${t.name} (/api/${t.key})`), sel);
        grants.append(row);
        sels.push({ appId: a.id, tableId: t.id, sel });
      }
    }
    const save = el('button', 'primary', 'Speichern');
    save.type = 'submit';
    save.dataset.role = 'rest-api-save';
    form.append(grid, on, grants, save);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api.setRestApiSettings({ url: url.value.trim(), token: token.value.trim(), enabled: enabled.checked, grants: sels.filter((x) => x.sel.value).map((x) => ({ appId: x.appId, tableId: x.tableId, mode: x.sel.value as 'read' | 'propose' | 'write' })) });
      if (!r.ok) return void toast(r.error.message, 'bad');
      toast(r.value.enabled ? 'REST-API gespeichert – verbinde mit dem Relay' : 'REST-API ausgeschaltet');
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
    box.append(el('h3', undefined, `Vorschläge von Agenten${pending.length ? ` (${pending.length} offen)` : ''}`));
    if (!all.length) box.append(el('p', 'meta', 'Noch keine Vorschläge. Gib eine Tabelle mit „Lesen, Ändern als Vorschlag“ frei – Änderungen eines Agenten erscheinen dann hier.'));
    const verb = { create: 'anlegen', update: 'ändern', remove: 'in den Papierkorb legen' } as const;
    const statusText = { pending: 'offen', approved: 'freigegeben', rejected: 'abgelehnt', failed: 'fehlgeschlagen' } as const;
    const valuesList = (v: Record<string, unknown> | undefined) => {
      const dl = el('dl', 'proposal-values');
      for (const [k, x] of Object.entries(v ?? {})) dl.append(el('dt', undefined, k), el('dd', undefined, Array.isArray(x) ? x.join(', ') : x === null ? '– leeren –' : String(x)));
      return dl;
    };
    for (const p of [...pending, ...all.filter((x) => x.status !== 'pending').slice(0, 10)]) {
      const card = el('article', `proposal s-${p.status}`);
      card.dataset.proposalId = p.id;
      const head = el('p', 'proposal-head');
      head.append(el('strong', undefined, `${p.agent}`), document.createTextNode(` möchte in „${p.tableName}“ ${p.recordLabel ? `„${p.recordLabel}“ ` : ''}${verb[p.method]}`), el('span', `tag`, statusText[p.status]));
      card.append(head, el('p', 'meta', new Date(p.createdAt).toLocaleString('de-DE')));
      if (p.reason) card.append(el('p', 'proposal-reason', `Begründung: ${p.reason}`));
      if (p.method !== 'remove') card.append(valuesList(p.values));
      if (p.message) card.append(el('p', 'meta', p.message));
      if (p.status === 'pending') {
        const row = el('div', 'row-actions');
        const yes = button('Freigeben', 'primary small', async () => {
          const r = await api.decideProposal(p.id, 'approve');
          if (!r.ok) return void toast(r.error.message, 'bad');
          if (r.value.status === 'failed') toast(`Nicht ausgeführt: ${r.value.message ?? ''}`, 'bad');
          else toast('Vorschlag ausgeführt', 'ok', r.value.txId ? { label: 'Rückgängig', run: async () => { const u = await api.undo(r.value.txId!); toast(u.ok ? 'Rückgängig gemacht' : u.error.message, u.ok ? 'ok' : 'bad'); } } : undefined);
          box.replaceWith(await proposalsPanel());
        });
        yes.dataset.role = 'proposal-approve';
        const no = button('Ablehnen', 'ghost small', async () => {
          const r = await api.decideProposal(p.id, 'reject');
          if (!r.ok) return void toast(r.error.message, 'bad');
          toast('Vorschlag abgelehnt');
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
  await renderApi();
}

/** Vorschau einer Übernahme (wie beim Import). */
function summary(s: ImportSummary): HTMLElement {
  const box = el('div', 'import-preview');
  box.dataset.role = 'connection-preview';
  const tbl = el('table', 'kv import-summary');
  const head = el('tr');
  for (const h of ['Tabelle', 'neu', 'geändert', 'unverändert', 'übersprungen', 'Papierkorb', 'Fehler']) head.append(el('th', undefined, h));
  tbl.append(head);
  for (const t of s.tables) {
    const tr = el('tr');
    for (const v of [t.name, t.create, t.update, t.unchanged, t.skipped, t.remove, t.errors.length]) tr.append(el('td', undefined, String(v)));
    tbl.append(tr);
  }
  box.append(tbl);
  const errs = s.tables.flatMap((t) => t.errors.map((e) => `Element ${e.row || '–'}: ${e.message}`));
  if (errs.length) {
    const ul = el('ul', 'import-errors');
    for (const e of errs.slice(0, 20)) ul.append(el('li', undefined, e));
    box.append(el('p', 'form-error', 'Mit Fehlern wird nichts übernommen – Zuordnung oder Daten prüfen:'), ul);
  }
  return box;
}
