import type { AppTemplate } from '@forge/definition';
import aufgaben from '../../../../schema/templates/aufgaben.forgetemplate.json';
import haushaltsbuch from '../../../../schema/templates/haushaltsbuch.forgetemplate.json';
import dokumententresor from '../../../../schema/templates/dokumententresor.forgetemplate.json';
import wiki from '../../../../schema/templates/wiki.forgetemplate.json';
import leadership from '../../../../schema/templates/leadership.forgetemplate.json';
import crm from '../../../../schema/templates/crm.forgetemplate.json';
import lifeos from '../../../../schema/templates/lifeos.forgetemplate.json';
import literatur from '../../../../schema/templates/literatur.forgetemplate.json';
import icm from '../../../../schema/templates/icm.forgetemplate.json';
import eventflow from '../../../../schema/templates/eventflow.forgetemplate.json';

export function builtinTemplates(): AppTemplate[] {
  return [
    crm as unknown as AppTemplate,
    lifeos as unknown as AppTemplate,
    aufgaben as unknown as AppTemplate,
    haushaltsbuch as unknown as AppTemplate,
    dokumententresor as unknown as AppTemplate,
    wiki as unknown as AppTemplate,
    literatur as unknown as AppTemplate,
    icm as unknown as AppTemplate,
    leadership as unknown as AppTemplate,
    eventflow as unknown as AppTemplate,
  ];
}
