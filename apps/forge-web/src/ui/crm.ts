import { referencePanel } from './app-references.ts';
import type { ReferencePoint } from '@forge/data-engine';
import type { AppDefinition, TableDef } from '@forge/definition';
import type { FieldValues, RecordData } from '@forge/data-engine';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, confirmBox, el, newOpId, toast, webLink } from './dom.ts';
import { input, labeled } from './controls.ts';
import { download } from './files.ts';
import crmTemplate from '../../../../schema/templates/crm.forgetemplate.json';
import { addDays, isoDay } from '@forge/view-model';
import { __ } from './i18n.ts';

interface Talk {
  id: string;
  date: string;
  kind: string;
  note: string;
}
interface Reminder {
  id: string;
  date: string;
  reason: string;
  source?: string;
  done?: boolean;
  hidden?: boolean;
}
interface Person {
  row: RecordData;
  data: Record<string, string>;
  groups: string[];
  talks: Talk[];
  reminders: Reminder[];
}
const kinds = ['Treffen', 'Telefonat', 'Nachricht', 'E-Mail', 'Videoanruf'];
// Gespeicherte Werte bleiben deutsch; übersetzt wird nur die Anzeige (ADR-0068).
const KIND_LABEL: Record<string, string> = { Treffen: __('Treffen'), Telefonat: __('Telefonat'), Nachricht: __('Nachricht'), 'E-Mail': __('E-Mail'), Videoanruf: __('Videoanruf') };
const kindLabel = (k: string) => KIND_LABEL[k] ?? k;
const STATUS_LABEL: Record<string, string> = { Erledigt: __('Erledigt'), Überfällig: __('Überfällig'), Heute: __('Heute'), Geplant: __('Geplant') };
const SECTION_LABEL: Record<string, string> = { Heute: __('Heute'), Kontakte: __('Kontakte'), Erinnerungen: __('Erinnerungen'), Einstellungen: __('Einstellungen') };
const SORT_LABEL: Record<string, string> = { Name: __('Name'), 'Letzter Kontakt': __('Letzter Kontakt'), 'Nächste Erinnerung': __('Nächste Erinnerung') };
const EMPTY_LABEL: Record<string, string> = { Überfällig: __('Keine überfälligen Erinnerungen.'), Heute: __('Keine heute fälligen Erinnerungen.'), Geplant: __('Keine geplanten Erinnerungen.'), Erledigt: __('Keine erledigten Erinnerungen.') };
const localDay = () => {
  const d = new Date();
  return isoDay(d.getFullYear(), d.getMonth() + 1, d.getDate());
};
const dateLabel = (s: string) => s.split('-').reverse().join('.');
/** Anlass zur Anzeige: erzeugte Anlässe (Rhythmus, Geburtstag) übersetzt, eigene unverändert. */
function reasonLabel(r: { id: string; reason: string }) {
  if (r.id.startsWith('rhythmus-') && r.reason === 'Kontaktrhythmus') return __('Kontaktrhythmus');
  if (r.id.startsWith('geburtstag-') && r.reason.startsWith('Geburtstag am ')) return __('Geburtstag am {datum}', { datum: r.reason.slice('Geburtstag am '.length) });
  return r.reason;
}
const newest = (p: Person) => p.talks.reduce((last, t) => (t.date > last ? t.date : last), '');
const status = (r: Reminder, day: string) =>
  r.done ? 'Erledigt' : r.date < day ? 'Überfällig' : r.date === day ? 'Heute' : 'Geplant';
function birthday(p: Person, day: string) {
  const [d, m] = (p.data.geburtstag ?? '').split('.').map(Number);
  if (!d || !m) return '';
  let y = Number(day.slice(0, 4));
  for (; y < Number(day.slice(0, 4)) + 9; y++) {
    const when = isoDay(y, m, d);
    if (when >= day && new Date(when + 'T12:00:00Z').getUTCDate() === d) return when;
  }
  return '';
}
function appointments(p: Person, day: string) {
  const result = p.reminders.filter((r) => !r.id.startsWith('rhythmus-') && !r.id.startsWith('geburtstag-'));
  const recurring = (id: string, date: string, reason: string) =>
    result.push(p.reminders.find((r) => r.id === id) ?? { id, date, reason });
  const base = newest(p) || p.data.start;
  if (base && Number(p.data.rhythmus) > 0) {
    const date = addDays(base, Number(p.data.rhythmus));
    recurring('rhythmus-' + date, date, 'Kontaktrhythmus');
  }
  const bd = birthday(p, day);
  if (bd) recurring('geburtstag-' + bd, addDays(bd, -Number(p.data.vorlauf || 0)), 'Geburtstag am ' + dateLabel(bd));
  for (const r of p.reminders) {
    const deferredBirthday = r.id.startsWith('geburtstag-') && r.date > r.id.slice('geburtstag-'.length);
    if ((r.done || deferredBirthday) && !result.some((x) => x.id === r.id)) result.push(r);
  }
  return result.filter((r) => !r.hidden).sort((a, b) => a.date.localeCompare(b.date));
}

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
function choice(options: [string, string][], value = '') {
  const select = el('select');
  for (const [v, label] of options) select.add(new Option(label, v));
  if (value) select.value = value;
  return select;
}
function editor(title: string) {
  const dialog = el('dialog', 'sheet');
  const form = el('form', 'form');
  form.append(el('h2', undefined, title));
  const grid = el('div', 'form-grid');
  const err = el('p', 'form-error');
  err.setAttribute('role', 'alert');
  const save = el('button', 'primary', __('Speichern'));
  save.type = 'submit';
  const actions = el('div', 'form-actions');
  actions.append(
    button(__('Abbrechen'), 'ghost', () => dialog.close()),
    save,
  );
  form.append(grid, err, actions);
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  return {
    field<T extends Control>(label: string, control: T, required = false) {
      control.required = required;
      grid.append(labeled(label, control));
      return control;
    },
    open(submit: () => Promise<void>) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        try {
          await submit();
          dialog.close();
        } catch (error) {
          err.textContent = (error as Error).message;
        } finally {
          save.disabled = false;
        }
      };
      dialog.showModal();
    },
  };
}

export async function startCrm(
  root: HTMLElement,
  header: HTMLElement,
  api: ForgeApi,
  def: AppDefinition,
  initial: { tableId?: string; recordId?: string; part?: string },
  below: HTMLElement[],
  navigate: (point: ReferencePoint) => void,
) {
  const peopleTable = def.tables.find((t) => t.key === 'kontakte' && !t.archived);
  const groupTable = def.tables.find((t) => t.key === 'gruppen' && !t.archived);
  if (!peopleTable || !groupTable || (initial.recordId && initial.tableId !== peopleTable.id)) return false;
  const contacts = peopleTable,
    groups = groupTable;
  // Nach inkompatiblen Studio-Änderungen bleiben die Daten im normalen Tabelleneditor erreichbar.
  for (const contract of crmTemplate.definition.tables) {
    const installed = def.tables.find((t) => t.key === contract.key);
    if (
      !contract.fields.every((f) =>
        installed?.fields.some((actual) => !actual.archived && actual.key === f.key && actual.type === f.type),
      )
    )
      return false;
  }
  const contactKeys = new Set(crmTemplate.definition.tables[0]!.fields.map((f) => f.key));
  const app = def.app.id;
  const sections = ['Heute', 'Kontakte', 'Erinnerungen', 'Einstellungen'];
  let section = initial.tableId === contacts.id ? 'Kontakte' : initial.tableId === groups.id ? 'Einstellungen' : 'Heute';
  let profile = initial.recordId ?? '';
  let people: Person[] = [],
    groupRows: RecordData[] = [];
  let term = '',
    sort = 'Name',
    group = '',
    openOnly = false;
  const nav = el('nav', 'tabs');
  nav.setAttribute('aria-label', __('CRM-Ansichten'));
  const body = el('section', 'crm');
  root.replaceChildren(header, nav, body, ...below);
  const action = (label: string, run: () => unknown) =>
    button(label, 'ghost', async () => {
      try {
        await run();
      } catch (error) {
        toast((error as Error).message, 'bad');
      }
    });
  async function rows(table: TableDef, scope: 'alive' | 'all') {
    const items: RecordData[] = [];
    for (;;) {
      const page = await api.query(app, { tableId: table.id, scope, limit: 500, offset: items.length });
      items.push(...page.records);
      if (!page.records.length || items.length >= page.total) return items;
    }
  }
  const groupName = (r: RecordData) => String(r.values[groups.primaryFieldId] ?? '');
  const groupKeyField = groups.fields.find((f) => f.key === 'kennung')?.id;
  const groupKey = (r: RecordData) => String((groupKeyField && r.values[groupKeyField]) || r.id);
  const names = (p: Person) => groupRows.filter((r) => p.groups.includes(groupKey(r))).map(groupName);
  async function reload() {
    const [records, gs] = await Promise.all([rows(contacts, 'all'), rows(groups, 'alive')]);
    groupRows = gs;
    people = records
      .filter((r) => r.values[contacts.primaryFieldId])
      .map((row) => {
        const data = Object.fromEntries(contacts.fields.map((f) => [f.key, String(row.values[f.id] ?? '')]));
        return {
          row,
          data,
          groups: JSON.parse(data.gruppen || '[]'),
          talks: JSON.parse(data.verlauf || '[]'),
          reminders: JSON.parse(data.termine || '[]'),
        };
      });
    draw();
  }
  async function write(table: TableDef, row: RecordData | undefined, values: FieldValues) {
    const result = row
      ? await api.update(app, table.id, row.id, values, row.version, newOpId())
      : await api.create(app, table.id, values, newOpId());
    if (!result.ok) throw Error(result.error.message);
    return result.record!;
  }
  async function patch(p: Person | undefined, data: Record<string, string | number | null>) {
    return write(
      contacts,
      p?.row,
      Object.fromEntries(contacts.fields.filter((f) => f.key in data).map((f) => [f.id, data[f.key] ?? null])),
    );
  }
  const active = () => people.filter((p) => !p.row.deletedAt);
  const open = (p: Person) => {
    profile = p.row.id;
    section = 'Kontakte';
    draw();
  };
  function personForm(p?: Person) {
    const e = editor(p ? __('Kontakt bearbeiten') : __('Kontakt hinzufügen'));
    const fields = new Map<string, Control>();
    for (const f of contacts.fields.filter((f) => contactKeys.has(f.key) && !['gruppen', 'verlauf', 'termine'].includes(f.key))) {
      const value = p?.data[f.key] ?? '';
      const control =
        f.type === 'long_text'
          ? el('textarea')
          : input(f.type === 'date' ? 'date' : f.type === 'integer' ? 'number' : 'text', value);
      control.value = value;
      if (control instanceof HTMLInputElement && f.type === 'integer') {
        control.min = f.key === 'vorlauf' ? '0' : '1';
        control.max = f.key === 'jahr' ? localDay().slice(0, 4) : '3660';
      }
      if (f.key === 'geburtstag' && control instanceof HTMLInputElement) control.placeholder = __('z. B. 07.04.');
      const label = ['telefon', 'email', 'links'].includes(f.key) ? __('{feld} (eine Angabe je Zeile)', { feld: f.label }) : f.label;
      fields.set(f.key, e.field(label, control, f.key === 'name'));
    }
    const selected = groupRows.map((r) => {
      const box = input('checkbox', groupKey(r));
      box.checked = !!p?.groups.includes(groupKey(r));
      return e.field(__('Gruppe · {name}', { name: groupName(r) }), box);
    });
    e.open(async () => {
      const data: Record<string, string | number | null> = {};
      for (const [key, c] of fields)
        data[key] = c.value.trim()
          ? c instanceof HTMLInputElement && c.type === 'number'
            ? Number(c.value)
            : c.value.trim()
          : null;
      if (!data.name) throw Error(__('Bitte einen Anzeigenamen angeben.'));
      if (data.geburtstag) {
        const match = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(String(data.geburtstag));
        const d = Number(match?.[1]),
          m = Number(match?.[2]);
        const check = new Date(Date.UTC(Number(data.jahr || 2000), m - 1, d));
        if (!match || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d)
          throw Error(__('Bitte einen gültigen Geburtstag eingeben.'));
        data.geburtstag = String(d).padStart(2, '0') + '.' + String(m).padStart(2, '0') + '.';
      } else if (data.jahr || data.vorlauf) throw Error(__('Bitte Tag und Monat des Geburtstags angeben.'));
      if (data.rhythmus && !p?.talks.length && !data.start) throw Error(__('Bitte ein Startdatum für den Kontaktrhythmus wählen.'));
      data.gruppen = JSON.stringify(selected.filter((c) => c.checked).map((c) => c.value));
      const row = await patch(p, data);
      profile = row.id;
      section = 'Kontakte';
      await reload();
    });
  }
  function appointmentForm(mode: 'talk' | 'reminder', p?: Person, talk?: Talk, reminder?: Reminder, complete?: Reminder) {
    const e = editor(
      mode === 'talk'
        ? talk
          ? __('Gespräch bearbeiten')
          : __('Kontakt festhalten')
        : reminder
          ? __('Erinnerung bearbeiten oder verschieben')
          : __('Erinnerung erstellen'),
    );
    const whom = e.field(
      __('Kontakt'),
      choice(
        active().map((x) => [x.row.id, x.data.name!]),
        p?.row.id,
      ),
      true,
    );
    whom.disabled = !!p;
    const date = e.field(__('Datum'), input('date', talk?.date ?? reminder?.date ?? localDay()), true);
    if (mode === 'talk') date.max = localDay();
    const kind =
      mode === 'talk'
        ? e.field(
            __('Art'),
            choice(
              kinds.map((k) => [k, kindLabel(k)]),
              talk?.kind,
            ),
          )
        : null;
    const note = e.field(mode === 'talk' ? __('Notiz') : __('Anlass'), el('textarea'), mode === 'reminder');
    note.value = talk?.note ?? reminder?.reason ?? '';
    const follow = mode === 'talk' && !talk ? e.field(__('Folgeerinnerung am'), input('date', '')) : null;
    const reason = follow ? e.field(__('Anlass der Folgeerinnerung'), input('text', '')) : null;
    e.open(async () => {
      const person = p ?? active().find((x) => x.row.id === whom.value);
      if (!person) throw Error(__('Bitte zuerst einen Kontakt hinzufügen.'));
      const rs = person.reminders.slice();
      const replace = (r: Reminder) => {
        const i = rs.findIndex((x) => x.id === r.id);
        if (i < 0) rs.push(r);
        else rs[i] = r;
      };
      const values: Record<string, string> = {};
      if (kind) {
        if (!!follow?.value !== !!reason?.value.trim()) throw Error(__('Für eine Folgeerinnerung bitte Datum und Anlass angeben.'));
        const item = { id: talk?.id ?? newOpId(), date: date.value, kind: kind.value, note: note.value.trim() };
        values.verlauf = JSON.stringify([...person.talks.filter((t) => t.id !== item.id), item]);
        if (follow?.value) replace({ id: newOpId(), date: follow.value, reason: reason!.value.trim(), source: item.id });
        if (complete) replace({ ...complete, done: true });
      } else {
        if (!note.value.trim()) throw Error(__('Bitte einen Anlass eingeben.'));
        replace({ ...reminder, id: reminder?.id ?? newOpId(), date: date.value, reason: note.value.trim() });
      }
      values.termine = JSON.stringify(rs);
      await patch(person, values);
      await reload();
    });
  }
  async function setReminder(p: Person, r: Reminder) {
    const remaining = p.reminders.filter((x) => x.id !== r.id);
    if (!r.hidden || r.id.startsWith('geburtstag-') || r.id.startsWith('rhythmus-')) remaining.push(r);
    await patch(p, { termine: JSON.stringify(remaining) });
    await reload();
  }
  const heading = (text: string) => body.append(el('h3', undefined, text));
  const empty = (text: string) => body.append(el('p', 'muted', text));
  function links(p: Person, part?: string) {
    return referencePanel(api, { appId: app, tableId: contacts.id, recordId: p.row.id, part }, navigate);
  }
  function reminderRow(p: Person, r: Reminder, details: boolean) {
    const box = el('article', 'data-panel');
    box.append(
      action(p.data.name + ' · ' + reasonLabel(r), () => open(p)),
      el('p', 'meta', STATUS_LABEL[status(r, localDay())] + ' · ' + dateLabel(r.date)),
    );
    if (details) {
      box.id = 'reminder-' + r.id;
      box.tabIndex = -1;
      if (p.reminders.some(stored => stored.id === r.id && !stored.hidden)) box.append(links(p, 'termine/' + r.id));
      const actions = el('div', 'diag-actions');
      if (r.source && p.talks.some((t) => t.id === r.source))
        actions.append(
          action(__('Ausgangsgespräch'), () => {
            open(p);
            const target = document.getElementById('talk-' + r.source);
            target?.focus();
            target?.scrollIntoView({ block: 'center' });
          }),
        );
      if (!r.done)
        actions.append(
          action(__('Erledigen'), () => setReminder(p, { ...r, done: true })),
          action(__('Erledigen mit Gespräch'), () => appointmentForm('talk', p, undefined, undefined, r)),
          action(__('Bearbeiten / Verschieben'), () => appointmentForm('reminder', p, undefined, r)),
        );
      actions.append(
        action(__('Erinnerung löschen'), async () => {
          if (await confirmBox(__('Erinnerung löschen?'), reasonLabel(r), __('Löschen'))) await setReminder(p, { ...r, hidden: true });
        }),
      );
      box.append(actions);
    }
    body.append(box);
  }
  function profileView(p: Person) {
    body.append(
      action(__('Zur Kontaktliste'), () => {
        profile = '';
        draw();
      }),
      el('h2', undefined, p.data.name),
      el('p', 'meta', names(p).join(' · ')),
      el('p', 'meta', newest(p) ? __('Letzter Kontakt {datum}', { datum: dateLabel(newest(p)) }) : __('Noch kein Gespräch erfasst.')),
    );
    const bar = el('div', 'toolbar');
    bar.append(
      action(__('Kontakt festhalten'), () => appointmentForm('talk', p)),
      action(__('Kontakt bearbeiten'), () => personForm(p)),
      action(__('Erinnerung erstellen'), () => appointmentForm('reminder', p)),
    );
    body.append(bar, links(p));
    heading(__('Offene Erinnerungen'));
    const pending = appointments(p, localDay()).filter((r) => !r.done);
    for (const r of pending) reminderRow(p, r, true);
    if (!pending.length) empty(__('Keine offenen Erinnerungen.'));
    heading(__('Verlauf'));
    for (const t of [...p.talks].sort((a, b) => b.date.localeCompare(a.date))) {
      const row = el('article', 'data-panel');
      row.id = 'talk-' + t.id;
      row.tabIndex = -1;
      row.append(
        el('strong', undefined, dateLabel(t.date) + ' · ' + kindLabel(t.kind)),
        el('p', undefined, t.note),
        action(__('Gespräch bearbeiten'), () => appointmentForm('talk', p, t)),
        action(__('Gespräch löschen'), async () => {
          if (await confirmBox(__('Gespräch löschen?'), __('Zugehörige Erinnerungen bleiben erhalten.'), __('Löschen'))) {
            await patch(p, {
              verlauf: JSON.stringify(p.talks.filter((x) => x.id !== t.id)),
              termine: JSON.stringify(p.reminders.map((r) => (r.source === t.id ? { ...r, source: undefined } : r))),
            });
            await reload();
          }
        }),
      );
      row.append(links(p, 'verlauf/' + t.id));
      body.append(row);
    }
    if (!p.talks.length) empty(__('Noch kein Gespräch festgehalten.'));
    heading(__('Persönliche Notizen'));
    empty(p.data.notizen || __('Noch keine persönlichen Notizen.'));
    const detail = el('details', 'data-panel');
    detail.append(el('summary', undefined, __('Kontaktdaten öffnen')));
    for (const key of ['alias', 'telefon', 'email', 'links', 'kontext', 'geburtstag', 'jahr']) {
      const value = p.data[key];
      if (!value) continue;
      const line = el('p', undefined, contacts.fields.find((f) => f.key === key)!.label + ' · ');
      if (key === 'links') {
        const links = value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
        links.forEach((v, index) => {
          if (index) line.append(el('br'));
          line.append(webLink(v));
        });
      } else line.append(value);
      detail.append(line);
    }
    body.append(
      detail,
      action(__('Archivieren'), async () => {
        const r = await api.remove(app, contacts.id, p.row.id, newOpId());
        if (!r.ok) throw Error(r.error.message);
        profile = '';
        await reload();
      }),
    );
  }
  function contactList() {
    const bar = el('div', 'toolbar'),
      list = el('div');
    const search = input('search', term);
    const groupFilter = choice(
      [['', __('Alle Gruppen')], ...groupRows.map((r): [string, string] => [groupKey(r), groupName(r)])],
      group,
    );
    const order = choice(
      ['Name', 'Letzter Kontakt', 'Nächste Erinnerung'].map((s) => [s, SORT_LABEL[s]!]),
      sort,
    );
    const pending = input('checkbox', '');
    pending.checked = openOnly;
    const refresh = () => {
      term = search.value;
      group = groupFilter.value;
      sort = order.value;
      openOnly = pending.checked;
      const query = term.trim().toLocaleLowerCase('de');
      const hits = active()
        .map((p) => {
          const next = appointments(p, localDay()).find((r) => !r.done)?.date ?? '';
          const texts = [
            p.data.name,
            p.data.alias,
            ...names(p),
            p.data.telefon,
            p.data.email,
            p.data.links,
            p.data.kontext,
            p.data.notizen,
            ...p.talks.map((t) => t.note),
          ];
          const match = texts.find((s) => s?.toLocaleLowerCase('de').includes(query));
          return { p, next, match, last: newest(p) };
        })
        .filter((x) => x.match !== undefined && (!group || x.p.groups.includes(group)) && (!openOnly || x.next));
      hits.sort(
        (a, b) =>
          (sort === 'Letzter Kontakt'
            ? b.last.localeCompare(a.last)
            : sort === 'Nächste Erinnerung'
              ? (a.next || '9999').localeCompare(b.next || '9999')
              : 0) || a.p.data.name!.localeCompare(b.p.data.name!, 'de'),
      );
      list.replaceChildren();
      for (const { p, match, last, next } of hits) {
        const card = el('article', 'data-panel');
        card.append(
          action(p.data.name!, () => open(p)),
          el(
            'p',
            'meta',
            [names(p).join(', '), last && __('Letzter Kontakt {datum}', { datum: dateLabel(last) }), next && __('Nächste Erinnerung {datum}', { datum: dateLabel(next) })]
              .filter(Boolean)
              .join(' · '),
          ),
        );
        if (query && match && match !== p.data.name) {
          const at = match.toLocaleLowerCase('de').indexOf(query);
          card.append(el('p', undefined, match.slice(Math.max(0, at - 32), at + query.length + 48)));
        }
        list.append(card);
      }
      if (!hits.length)
        list.append(
          el('p', 'muted', active().length ? __('Keine passenden Kontakte.') : __('Noch keine Kontakte. Ein Anzeigename genügt.')),
        );
    };
    search.oninput = refresh;
    groupFilter.onchange = refresh;
    order.onchange = refresh;
    pending.onchange = refresh;
    bar.append(
      labeled(__('Suche'), search),
      labeled(__('Gruppe'), groupFilter),
      labeled(__('Sortierung'), order),
      labeled(__('Mit offener Erinnerung'), pending),
      action(__('Kontakt hinzufügen'), () => personForm()),
    );
    body.append(bar, list);
    refresh();
  }
  function settings() {
    heading(__('Gruppen'));
    function groupForm(r?: RecordData) {
      const e = editor(r ? __('Gruppe umbenennen') : __('Gruppe hinzufügen'));
      const name = e.field(__('Gruppenname'), input('text', r ? groupName(r) : ''), true);
      e.open(async () => {
        const value = name.value.trim();
        if (
          !value ||
          groupRows.some((g) => g.id !== r?.id && groupName(g).toLocaleLowerCase('de') === value.toLocaleLowerCase('de'))
        )
          throw Error(__('Bitte einen neuen Gruppennamen eingeben.'));
        await write(groups, r, {
          [groups.primaryFieldId]: value,
          ...(!r && groupKeyField ? { [groupKeyField]: newOpId() } : {}),
        });
        await reload();
      });
    }
    body.append(action(__('Gruppe hinzufügen'), () => groupForm()));
    if (!groupRows.length) empty(__('Noch keine Gruppen.'));
    for (const r of groupRows) {
      const row = el('div', 'diag-actions');
      row.append(
        el('strong', undefined, groupName(r)),
        action(__('Umbenennen'), () => groupForm(r)),
        action(__('Gruppe entfernen'), async () => {
          if (!(await confirmBox(__('Gruppe entfernen?'), __('Die Kontakte und ihre Verläufe bleiben erhalten.'), __('Entfernen')))) return;
          const result = await api.remove(app, groups.id, r.id, newOpId());
          if (!result.ok) throw Error(result.error.message);
          group = '';
          await reload();
        }),
      );
      body.append(row);
    }
    heading(__('Benachrichtigungen'));
    empty(
      __('Fällige Erinnerungen erscheinen immer unter Heute. Ein freiwilliger Browserhinweis erscheint beim Öffnen von Heute auf diesem Gerät. Dafür muss CUONG OS geöffnet sein.'),
    );
    const key = 'cuong.crm.hinweise.' + app;
    const opt = input('checkbox', '');
    opt.checked =
      localStorage.getItem(key) === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';
    opt.onchange = async () => {
      try {
        if (opt.checked && (typeof Notification === 'undefined' || (await Notification.requestPermission()) !== 'granted')) {
          opt.checked = false;
          toast(__('Browserhinweise sind hier nicht verfügbar.'));
        }
        localStorage.setItem(key, opt.checked ? '1' : '0');
      } catch {
        opt.checked = false;
        toast(__('Browserhinweise sind hier nicht verfügbar.'));
      }
    };
    body.append(labeled(__('Browserhinweis aktivieren'), opt));
    heading(__('Export'));
    body.append(
      action(__('CRM-Daten exportieren'), () =>
        download({
          fileName: 'persoenliches-crm.json',
          mime: 'application/json',
          bytes: new TextEncoder().encode(
            JSON.stringify(
              {
                gruppen: groupRows.map((r) => ({ id: groupKey(r), name: groupName(r) })),
                kontakte: people.map((p) => ({
                  id: p.row.id,
                  archiviert: !!p.row.deletedAt,
                  ...Object.fromEntries(Object.entries(p.data).filter(([k]) => !['gruppen', 'verlauf', 'termine'].includes(k))),
                  gruppen: p.groups.filter((id) => groupRows.some((g) => groupKey(g) === id)),
                  verlauf: p.talks,
                  erinnerungen: p.reminders.filter((r) => !r.hidden),
                })),
              },
              null,
              2,
            ),
          ),
        }),
      ),
    );
    heading(__('Archiv'));
    const archived = people.filter((p) => p.row.deletedAt);
    if (!archived.length) empty(__('Das Archiv ist leer.'));
    for (const p of archived) {
      const row = el('div', 'diag-actions');
      row.append(
        el('strong', undefined, p.data.name),
        action(__('Wiederherstellen'), async () => {
          const r = await api.restore(app, contacts.id, p.row.id, newOpId());
          if (!r.ok) throw Error(r.error.message);
          await reload();
        }),
        action(__('Endgültig löschen'), async () => {
          if (
            !(await confirmBox(
              __('Kontakt endgültig löschen?'),
              __('{name} mit allen Notizen, Gesprächen und Erinnerungen unwiderruflich löschen?', { name: p.data.name ?? '' }),
              __('Endgültig löschen'),
            ))
          )
            return;
          const r = await api.purge(app, contacts.id, p.row.id, newOpId());
          if (!r.ok) throw Error(r.error.message);
          await reload();
        }),
      );
      body.append(row);
    }
  }
  let notified = '';
  function draw() {
    body.replaceChildren();
    nav.replaceChildren(
      ...sections.map((s) => {
        const b = button(SECTION_LABEL[s]!, section === s ? 'tab active' : 'tab', () => {
          section = s;
          profile = '';
          draw();
        });
        if (section === s) b.setAttribute('aria-current', 'page');
        return b;
      }),
    );
    const p = active().find((x) => x.row.id === profile);
    if (section === 'Kontakte' && p) return profileView(p);
    body.append(el('h2', undefined, SECTION_LABEL[section]));
    if (section === 'Kontakte') return contactList();
    if (section === 'Einstellungen') return settings();
    const day = localDay();
    const all = active()
      .flatMap((person) => appointments(person, day).map((r) => ({ person, r })))
      .sort((a, b) => a.r.date.localeCompare(b.r.date));
    const bar = el('div', 'toolbar');
    if (section === 'Heute') bar.append(action(__('Kontakt hinzufügen'), () => personForm()));
    if (section === 'Heute') bar.append(action(__('Kontakt festhalten'), () => appointmentForm('talk')));
    bar.append(action(__('Erinnerung erstellen'), () => appointmentForm('reminder')));
    for (const b of bar.querySelectorAll('button')) if (b.textContent !== __('Kontakt hinzufügen')) b.disabled = !active().length;
    body.append(bar);
    if (!active().length) empty(__('Ein Anzeigename genügt für den ersten Kontakt.'));
    const today = section === 'Heute';
    for (const label of today ? ['Überfällig', 'Heute', 'Geplant'] : ['Überfällig', 'Heute', 'Geplant', 'Erledigt']) {
      const items = all.filter((x) => status(x.r, day) === label);
      const onlyUpcoming = today && label === 'Geplant' && items.length > 0 && !all.some((x) => !x.r.done && x.r.date <= day);
      heading(
        onlyUpcoming ? __('Geplant · Nächste Fälligkeit {datum}', { datum: dateLabel(items[0]!.r.date) }) : label === 'Heute' ? __('Heute fällig') : STATUS_LABEL[label]!,
      );
      if (!items.length)
        empty(EMPTY_LABEL[label]!);
      for (const x of items) reminderRow(x.person, x.r, !today);
    }
    if (today) {
      const due = all.filter((x) => !x.r.done && x.r.date <= day);
      if (
        due.length &&
        notified !== day &&
        localStorage.getItem('cuong.crm.hinweise.' + app) === '1' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(__('CUONG OS · {n} fällige Erinnerungen', { n: due.length }));
          notified = day;
        } catch {
          /* In-App-Anzeige bleibt verfügbar. */
        }
      }
      heading(__('Bevorstehende Geburtstage'));
      const birthdays = active()
        .map((person) => ({ person, date: birthday(person, day) }))
        .filter((x) => x.date && x.date <= addDays(day, 30))
        .sort((a, b) => a.date.localeCompare(b.date));
      if (!birthdays.length) empty(__('Keine Geburtstage in den nächsten 30 Tagen.'));
      for (const x of birthdays)
        body.append(action(x.person.data.name + ' · ' + __('Geburtstag am {datum}', { datum: dateLabel(x.date) }), () => open(x.person)));
      heading(__('Zuletzt erfasste Kontakte'));
      for (const person of active()
        .sort((a, b) => b.row.createdAt.localeCompare(a.row.createdAt))
        .slice(0, 5))
        body.append(action(person.data.name + ' · ' + __('Neu erfasst'), () => open(person)));
      if (!active().length) empty(__('Noch keine Kontakte erfasst.'));
    }
  }
  try {
    await reload();
    if (initial.part && initial.recordId) {
      const [type, id] = initial.part.split('/');
      const p = active().find(x => x.row.id === initial.recordId);
      const reminder = p?.reminders.find(r => type === 'termine' && r.id === id && r.done && !r.hidden);
      if (p && reminder) { heading(__('Erledigte Erinnerung')); reminderRow(p, reminder, true); }
      const node = document.getElementById((type === 'verlauf' ? 'talk-' : 'reminder-') + id);
      node?.focus();
      node?.scrollIntoView({ block: 'center' });
    }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
    toast(__('Die CRM-Felder konnten nicht gelesen werden. Die Tabellenansicht ist geöffnet.'), 'bad');
    return false;
  }
  return true;
}
