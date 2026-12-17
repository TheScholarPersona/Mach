/**
 * ICM-Workflow (ADR-0075): erzeugt aus einem Workflow der Vorlage „ICM-Workflow“ (Kennzeichen `x-cuong-icm`) die
 * Ordnerstruktur der Interpretable Context Methodology – `CONTEXT.md` des Workflows und je Stage
 * `stages/NN_name/CONTEXT.md` mit Inputs, Ablauf, Outputs, Prüfung und Freigabe. Rein, ohne Datenbank.
 */
import type { AppDefinition } from '@forge/definition';

export interface IcmStage {
  nr: number;
  title: string;
  /** Bezeichnung der Auswahl „Ausführung“ (z. B. Skript, Agent, Mensch). */
  executor: string;
  inputs: string;
  process: string;
  outputs: string;
  verify: string;
  gate: boolean;
  gateText: string;
}

export interface IcmWorkflow {
  name: string;
  purpose: string;
  folder: string;
  rules: string;
  references: string;
  stages: IcmStage[];
}

export interface IcmFile {
  path: string;
  text: string;
}

export const isIcmApp = (def: AppDefinition): boolean => def['x-cuong-icm'] === 1;

const UMLAUT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'ae', Ö: 'oe', Ü: 'ue' };

/** Ordner- bzw. Dateiname: klein, Umlaute umschrieben, nur a–z, 0–9 und _ (höchstens 40 Zeichen). */
export function icmSlug(text: string, fallback = 'workflow'): string {
  const s = text
    .replace(/[äöüßÄÖÜ]/g, (c) => UMLAUT[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/, '');
  return s || fallback;
}

export const stageFolder = (s: Pick<IcmStage, 'nr' | 'title'>): string => `${String(s.nr).padStart(2, '0')}_${icmSlug(s.title, 'stage')}`;

const block = (text: string): string => (text.trim() ? text.trim() : '- (nicht festgelegt)');

/** Stages nach Nummer, bei gleicher Nummer nach Titel. */
const ordered = (stages: readonly IcmStage[]): IcmStage[] => [...stages].sort((a, b) => a.nr - b.nr || a.title.localeCompare(b.title, 'de'));

/** Hinweise zu einem Workflow, die einen Agenten ins Raten bringen würden. */
export function icmProblems(w: IcmWorkflow): string[] {
  const out: string[] = [];
  if (!w.stages.length) out.push('Der Workflow hat noch keine Stage.');
  const seen = new Map<number, string>();
  for (const s of ordered(w.stages)) {
    const label = `Stage ${String(s.nr).padStart(2, '0')} „${s.title}“`;
    if (seen.has(s.nr)) out.push(`${label}: Nummer ${s.nr} ist schon an „${seen.get(s.nr)}“ vergeben.`);
    else seen.set(s.nr, s.title);
    if (!s.inputs.trim()) out.push(`${label}: Inputs fehlen – der Agent weiß nicht, was er laden darf.`);
    if (!s.outputs.trim()) out.push(`${label}: Outputs fehlen – die nächste Stage hat keine Übergabe.`);
    if (s.gate && !s.gateText.trim()) out.push(`${label}: Freigabe ohne Angabe, was freigegeben wird.`);
  }
  return out;
}

/** Ordnerstruktur nach ICM: `<ordner>/CONTEXT.md` und `<ordner>/stages/NN_name/CONTEXT.md`. */
export function icmContractFiles(w: IcmWorkflow): IcmFile[] {
  const root = icmSlug(w.folder || w.name);
  const stages = ordered(w.stages);
  const lines = [`# Workflow „${w.name}“`, ''];
  if (w.purpose.trim()) lines.push(w.purpose.trim(), '');
  lines.push('Nur den Vertrag der aktuellen Stage und die dort genannten Inputs laden.', '');
  lines.push('## Regeln', '', block(w.rules), '');
  lines.push('## Stages', '', '| Nr. | Stage | Ausführung | Freigabe |', '|---|---|---|---|');
  for (const s of stages) {
    lines.push(`| ${String(s.nr).padStart(2, '0')} | [${s.title}](stages/${stageFolder(s)}/CONTEXT.md) | ${s.executor || '–'} | ${s.gate ? s.gateText.trim() || 'ja' : '–'} |`);
  }
  lines.push('', '## Referenzen', '', block(w.references), '');
  const files: IcmFile[] = [{ path: `${root}/CONTEXT.md`, text: lines.join('\n') }];
  stages.forEach((s, i) => {
    const next = stages[i + 1];
    const gate = s.gate
      ? `- ${s.gateText.trim() || 'Ergebnis prüfen'}: nach dem Schreiben stoppen und auf eine menschliche Freigabe warten.${next ? `\n- Nach der Freigabe weiter zu Stage ${String(next.nr).padStart(2, '0')} „${next.title}“.` : ''}`
      : next
        ? `- Keines; weiter zu Stage ${String(next.nr).padStart(2, '0')} „${next.title}“.`
        : '- Keines; letzte Stage.';
    const text = [
      `# Stage ${String(s.nr).padStart(2, '0')} – ${s.title}`,
      '',
      ...(s.executor ? [`Ausführung: ${s.executor}`, ''] : []),
      '## Inputs',
      '',
      block(s.inputs),
      '',
      '## Ablauf',
      '',
      block(s.process),
      '',
      '## Outputs',
      '',
      block(s.outputs),
      '',
      '## Verify',
      '',
      block(s.verify),
      '',
      '## Review Gate',
      '',
      gate,
      '',
    ].join('\n');
    files.push({ path: `${root}/stages/${stageFolder(s)}/CONTEXT.md`, text });
  });
  return files;
}
