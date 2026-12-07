// Tests der Übersetzungsprüfung (ADR-0068): Schlüssel nur als feste Zeichenkette, vollständige englische Einträge.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { check, extract } from '../check-i18n.mjs';

describe('Übersetzungsprüfung', () => {
  it('liest Schlüssel aus __() in einfachen und doppelten Anführungszeichen', () => {
    const { keys, bad } = extract(`el('p', undefined, __('Hallo {name}', { name })); b(__("Ab\\"c")); x.__('nicht'); foo__('auch nicht');`);
    expect(keys).toEqual(['Hallo {name}', 'Ab"c']);
    expect(bad).toEqual([]);
  });

  it('lehnt Template-Strings und Variablen als Schlüssel ab', () => {
    const { bad } = extract("a\n__(`Hallo ${x}`);\n__(text);");
    expect(bad).toEqual([2, 3]);
  });

  it('meldet fehlende, leere und ungenutzte Übersetzungen sowie abweichende Platzhalter', () => {
    const files = [['a.ts', "__('Ja'); __('Neu {n}'); __('Leer'); __('Fehlt')"]];
    const { errors } = check(files, { Ja: 'Yes', 'Neu {n}': 'New {count}', Leer: ' ', Alt: 'Old' });
    expect(errors).toEqual([
      'a.ts: Platzhalter passen nicht für „Neu {n}“',
      'a.ts: leere Übersetzung für „Leer“',
      'a.ts: keine englische Übersetzung für „Fehlt“',
      'en.json: „Alt“ wird nicht verwendet',
    ]);
  });

  it('englisches Wörterbuch ist sortiert und ohne doppelte Einträge', () => {
    const raw = readFileSync(new URL('../../apps/forge-web/src/i18n/en.json', import.meta.url), 'utf8');
    const keys = [...raw.matchAll(/^ "((?:[^"\\]|\\.)*)":/gm)].map((m) => JSON.parse(`"${m[1]}"`));
    expect(keys.length).toBe(Object.keys(JSON.parse(raw)).length);
    expect(keys).toEqual([...keys].sort());
  });
});
