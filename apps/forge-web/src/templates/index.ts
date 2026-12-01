/**
 * Eingebaute Vorlagen (Stufe E3). „Fahrzeugverwaltung“ entsteht aus dem Beispiel-Fixture (unverändert, Regel 8),
 * die übrigen liegen als offene Dateien unter schema/templates und werden dort von Tests geprüft.
 */
import type { AppTemplate } from '@forge/definition';
import aufgaben from '../../../../schema/templates/aufgaben.forgetemplate.json';
import haushaltsbuch from '../../../../schema/templates/haushaltsbuch.forgetemplate.json';
import dokumententresor from '../../../../schema/templates/dokumententresor.forgetemplate.json';
import wiki from '../../../../schema/templates/wiki.forgetemplate.json';
import leadership from '../../../../schema/templates/leadership.forgetemplate.json';
import { fahrzeugverwaltungTemplate } from './fahrzeugverwaltung.ts';

export function builtinTemplates(): AppTemplate[] {
  return [
    {
      format: 'forge.template',
      formatVersion: 1,
      template: { name: 'Fahrzeugverwaltung', description: 'Fahrzeuge und Halter mit Verknüpfung, Formel, Kanban und Dashboard.', createdAt: '2026-11-30T00:00:00.000Z' },
      definition: fahrzeugverwaltungTemplate(),
    },
    aufgaben as unknown as AppTemplate,
    haushaltsbuch as unknown as AppTemplate,
    dokumententresor as unknown as AppTemplate,
    wiki as unknown as AppTemplate,
    leadership as unknown as AppTemplate,
  ];
}
