/**
 * SharePoint-Paket (ADR-0095): eine App als Listen für SharePoint Online – Beschreibung (schema.json), eine CSV je Tabelle,
 * Anhänge und ein festes PowerShell-Skript (PnP.PowerShell), das der Anwender mit eigener Anmeldung ausführt.
 * Reine Funktionen: keine Datenbank, kein Netz. Physische Namen nur aus IDs (Listen-URL `Lists/T_…`, Spalten `F_…`).
 */
import type { FieldDef } from '@forge/definition';
import { decodeFileRef, type CanonicalValue } from '@forge/field-types';
import type { AppModel, FieldModel, RecordData, TableModel } from '@forge/data-engine';
import { displayValue } from './markdown-export.ts';

export const SHAREPOINT_FORMAT = 'cuong.sharepoint';
export const SHAREPOINT_VERSION = 1;
/** SharePoint begrenzt einzeilige Texte (auch „Title“) auf 255 Zeichen. */
export const SP_TEXT_MAX = 255;

export type SpFieldType = 'Text' | 'Note' | 'Number' | 'Currency' | 'DateTime' | 'DateOnly' | 'Boolean' | 'Choice' | 'MultiChoice' | 'Lookup' | 'LookupMulti';

export interface SpField {
  /** Spaltenname in SharePoint, aus der Feld-ID abgeleitet (unveränderlich). */
  internalName: string;
  displayName: string;
  type: SpFieldType;
  /** Feld in CUONG OS. */
  source: string;
  choices?: string[];
  /** Ziel-Liste (URL) bei Lookup. */
  lookupList?: string;
  percent?: boolean;
  /** Fester Wert (Formel, Zusammenfassung, Autonummer): wird in SharePoint nicht neu berechnet. */
  fixed?: boolean;
}

export interface SpList {
  tableId: string;
  title: string;
  url: string;
  /** Hauptfeld → Spalte „Title“. */
  titleField: { source: string; displayName: string };
  fields: SpField[];
  /** Pfad der CSV im Paket. */
  csv: string;
  /** Datei- oder Bildfelder → Anlagen am Listeneintrag. */
  attachments: boolean;
}

export interface SpLoss {
  table: string;
  field: string;
  note: string;
}

export interface SpSchema {
  format: typeof SHAREPOINT_FORMAT;
  version: typeof SHAREPOINT_VERSION;
  app: { id: string; name: string };
  createdAt: string;
  lists: SpList[];
  /** Was in SharePoint anders ist oder fehlt – Anzeige vor dem Export und in der README. */
  losses: SpLoss[];
}

const tail = (id: string) => id.slice(id.indexOf('_') + 1);
export const spListUrl = (tableId: string) => `Lists/T_${tail(tableId)}`;
export const spFieldName = (fieldId: string) => `F_${tail(fieldId)}`;
const exactName = (fieldId: string) => `${spFieldName(fieldId)}_x`;

/** Spalten eines Felds (meist eine; Währung zwei) oder ein Verlust mit Begründung. */
function mapField(model: AppModel, tm: TableModel, m: FieldModel): { fields: SpField[]; losses: string[] } | null {
  const f = m.field;
  const base = { internalName: spFieldName(f.id), displayName: f.label, source: f.id };
  const opts = (f.options ?? {}) as Record<string, unknown>;
  const fixed = (note: string) => ({ fields: [{ ...base, type: 'Note' as const, fixed: true }], losses: [note] });
  switch (m.storage.kind) {
    case 'inverse':
      return { fields: [], losses: ['Rückseite einer Verknüpfung – in SharePoint über die Lookup-Spalte der anderen Liste sichtbar'] };
    case 'rollup':
      return fixed('Zusammenfassung als fester Wert – SharePoint rechnet sie nicht nach');
    case 'computed':
      if (f.type !== 'formula') return fixed('berechneter Wert als fester Wert');
  }
  switch (f.type) {
    case 'text':
      return { fields: [{ ...base, type: (f.validation?.maxLength ?? Infinity) <= SP_TEXT_MAX ? 'Text' : 'Note' }], losses: [] };
    case 'email':
    case 'phone':
    case 'time':
      return { fields: [{ ...base, type: 'Text' }], losses: [] };
    case 'url':
    case 'address':
    case 'geo':
      return { fields: [{ ...base, type: 'Note' }], losses: f.type === 'url' ? [] : ['als Text'] };
    case 'long_text':
      return { fields: [{ ...base, type: 'Note' }], losses: opts.format === 'markdown' ? ['Markdown als Klartext; [[Verweise]] und Zitate ohne Verknüpfung'] : [] };
    case 'integer':
    case 'decimal':
      return { fields: [{ ...base, type: 'Number' }], losses: [] };
    case 'percent':
      return { fields: [{ ...base, type: 'Number', percent: true }], losses: [] };
    case 'currency':
      return {
        fields: [{ ...base, type: 'Currency' }, { internalName: exactName(f.id), displayName: `${f.label} (exakt)`, type: 'Text', source: f.id }],
        losses: [`SharePoint speichert Beträge als Gleitkommazahl; der genaue Betrag steht in „${f.label} (exakt)“`],
      };
    case 'date':
      return { fields: [{ ...base, type: 'DateOnly' }], losses: [] };
    case 'datetime':
      return { fields: [{ ...base, type: 'DateTime' }], losses: [] };
    case 'created_at':
    case 'updated_at':
      return { fields: [{ ...base, type: 'DateTime' }], losses: ['Zeitpunkt aus CUONG OS als Wert; SharePoint führt eigene Spalten „Erstellt“ und „Geändert“'] };
    case 'boolean':
      return { fields: [{ ...base, type: 'Boolean' }], losses: [] };
    case 'single_select':
    case 'multi_select': {
      const choices = ((opts.choices as { label: string; archived?: boolean }[] | undefined) ?? []).filter((c) => !c.archived).map((c) => c.label);
      return { fields: [{ ...base, type: f.type === 'single_select' ? 'Choice' : 'MultiChoice', choices }], losses: [] };
    }
    case 'reference': {
      const rel = m.relation ?? (typeof opts.relationId === 'string' ? model.relations.get(opts.relationId) : undefined);
      const target = rel ? model.tables.get(rel.to.tableId) : undefined;
      if (!rel || !target || target.table.archived) return { fields: [], losses: ['Ziel der Verknüpfung liegt in einer anderen App oder ist archiviert – nicht übertragen'] };
      const multi = rel.kind === 'many_to_many';
      return { fields: [{ ...base, type: multi ? 'LookupMulti' : 'Lookup', lookupList: spListUrl(target.table.id) }], losses: target.table.id === tm.table.id ? ['Verknüpfung in dieselbe Liste'] : [] };
    }
    case 'file':
    case 'image':
      return { fields: [{ ...base, type: 'Note' }], losses: ['Dateien als Anlagen am Listeneintrag; die Spalte nennt die Dateinamen'] };
    case 'formula':
      return fixed('Formel als fester Wert – SharePoint rechnet sie nicht nach');
    case 'autonumber':
      return fixed('Autonummer als fester Wert');
    default:
      return null;
  }
}

/** Beschreibung der Listen ohne Daten (Vorschau im Export-Dialog und schema.json). */
export function sharePointSchema(model: AppModel, createdAt: string): SpSchema {
  const lists: SpList[] = [];
  const losses: SpLoss[] = [];
  for (const tm of model.tables.values()) {
    if (tm.table.archived) continue;
    const primary = tm.fields.get(tm.table.primaryFieldId)!;
    const fields: SpField[] = [];
    let attachments = false;
    for (const m of tm.ordered) {
      if (m.field.archived || m.field.id === primary.field.id) continue;
      const r = mapField(model, tm, m);
      if (!r) {
        losses.push({ table: tm.table.name, field: m.field.label, note: 'Feldtyp wird nicht übertragen' });
        continue;
      }
      fields.push(...r.fields);
      for (const note of r.losses) losses.push({ table: tm.table.name, field: m.field.label, note });
      if (m.field.type === 'file' || m.field.type === 'image') attachments = true;
    }
    if (primary.field.type !== 'text') losses.push({ table: tm.table.name, field: primary.field.label, note: 'Hauptfeld als Text in der Spalte „Title“' });
    lists.push({ tableId: tm.table.id, title: tm.table.name, url: spListUrl(tm.table.id), titleField: { source: primary.field.id, displayName: primary.field.label }, fields, csv: `data/T_${tail(tm.table.id)}.csv`, attachments });
  }
  // Lookup-Spalten pro Ansicht: SharePoint zeigt höchstens 12 (Schwellenwert)
  for (const l of lists) {
    const n = l.fields.filter((f) => f.type === 'Lookup' || f.type === 'LookupMulti').length;
    if (n > 12) losses.push({ table: l.title, field: '—', note: `${n} Lookup-Spalten; SharePoint zeigt höchstens 12 in einer Ansicht` });
  }
  return { format: SHAREPOINT_FORMAT, version: SHAREPOINT_VERSION, app: { id: model.def.app.id, name: model.def.app.name }, createdAt, lists, losses };
}

/** Sicherer Dateiname für Anlagen in SharePoint und im ZIP (keine Pfadteile, keine verbotenen Zeichen). */
export function spFileName(name: string): string {
  const clean = [...name].map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|#%'.includes(c) ? '_' : c)).join('').replace(/^[.\s]+/, '').trim().slice(0, 120);
  return clean || 'datei';
}

function csvCell(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export interface SpRows {
  csv: string;
  /** Anlagen: Pfad im Paket → SHA-256 der Datei. */
  files: Map<string, string>;
  /** Titel, die auf 255 Zeichen gekürzt wurden. */
  truncated: number;
}

/**
 * CSV einer Liste: ForgeId, Title, je Spalte ein Wert in fester Schreibweise (Zahlen mit Punkt aus dem exakten Wert,
 * Datum ISO, Auswahl als Bezeichnung, Mehrfachwerte und Verknüpfungen als JSON-Liste von ForgeIds), dazu _Files.
 * Keine Formel-Maskierung: das Skript liest die Werte unverändert (die CSV ist nicht für Tabellenkalkulationen gedacht).
 */
export function sharePointRows(list: SpList, tm: TableModel, records: readonly RecordData[], labels: Record<string, Record<string, string>>): SpRows {
  const header = ['ForgeId', 'Title', ...list.fields.map((f) => f.internalName), ...(list.attachments ? ['_Files'] : [])];
  const lines = [header.join(',')];
  const files = new Map<string, string>();
  let truncated = 0;
  const primary = tm.fields.get(list.titleField.source)!.field;
  const fileFields = tm.ordered.filter((m) => !m.field.archived && (m.field.type === 'file' || m.field.type === 'image'));
  for (const r of records) {
    let title = displayValue(primary, r, labels).replace(/\s+/g, ' ').trim();
    if (title.length > SP_TEXT_MAX) {
      title = `${title.slice(0, SP_TEXT_MAX - 1)}…`;
      truncated++;
    }
    const cells = [r.id, title];
    for (const sf of list.fields) cells.push(cellValue(sf, tm.fields.get(sf.source)!, r, labels));
    if (list.attachments) {
      const paths: string[] = [];
      const used = new Set<string>();
      for (const m of fileFields) {
        for (const ref of refsOf(r.values[m.field.id])) {
          let name = spFileName(ref.name);
          for (let i = 2; used.has(name.toLowerCase()); i++) name = spFileName(ref.name).replace(/(\.[^.]*)?$/, (ext) => `-${i}${ext}`);
          used.add(name.toLowerCase());
          const p = `files/T_${tail(tm.table.id)}/${r.id}/${name}`;
          files.set(p, ref.sha256);
          paths.push(p);
        }
      }
      cells.push(paths.length ? JSON.stringify(paths) : '');
    }
    lines.push(cells.map(csvCell).join(','));
  }
  return { csv: '\ufeff' + lines.join('\r\n') + '\r\n', files, truncated };
}

function refsOf(v: unknown): { sha256: string; name: string }[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((s) => {
    const r = typeof s === 'string' ? decodeFileRef(s) : null;
    return r ? [{ sha256: r.sha256, name: r.name }] : [];
  });
}

function cellValue(sf: SpField, m: FieldModel, r: RecordData, labels: Record<string, Record<string, string>>): string {
  const f: FieldDef = m.field;
  const v = (r.values[f.id] ?? null) as CanonicalValue | null;
  if (sf.fixed) return displayValue(f, r, labels);
  if (v === null || v === undefined) return '';
  const choiceLabel = (id: string) => ((f.options as { choices?: { id: string; label: string }[] } | undefined)?.choices ?? []).find((c) => c.id === id)?.label ?? id;
  switch (sf.type) {
    case 'Number':
    case 'Currency':
      return String(m.module.toJson(v, m.spec) ?? '');
    case 'Text':
      if (sf.internalName.endsWith('_x')) return `${String(m.module.toJson(v, m.spec) ?? '')} ${String((f.options as { currency?: string } | undefined)?.currency ?? '')}`.trim();
      return displayValue(f, r, labels);
    case 'Boolean':
      return v ? 'true' : 'false';
    case 'DateOnly':
    case 'DateTime':
      return String(m.module.toJson(v, m.spec) ?? '');
    case 'Choice':
      return choiceLabel(String(v));
    case 'MultiChoice':
      return JSON.stringify((Array.isArray(v) ? v : [v]).map((x) => choiceLabel(String(x))));
    case 'Lookup':
      return typeof v === 'string' ? v : '';
    case 'LookupMulti':
      return JSON.stringify(Array.isArray(v) ? v : [v]);
    case 'Note':
      if (f.type === 'file' || f.type === 'image') return refsOf(v).map((x) => x.name).join('\n');
      if (f.type === 'long_text' || f.type === 'text' || f.type === 'url') return String(v);
      return displayValue(f, r, labels);
  }
}

/** Kurzanleitung und Liste der Unterschiede (README.md im Paket). */
export function sharePointReadme(schema: SpSchema, stats: { records: number; files: number; missingFiles: number; truncated: number }): string {
  const lines = [
    `# ${schema.app.name} → SharePoint`,
    '',
    `Erstellt mit CUONG OS am ${schema.createdAt.slice(0, 10)}: ${schema.lists.length} Listen, ${stats.records} Einträge, ${stats.files} Anlagen.`,
    '',
    '## So geht es',
    '',
    '1. PowerShell 7 installieren (Windows, macOS oder Linux).',
    '2. Einmalig: `Install-Module PnP.PowerShell -Scope CurrentUser`.',
    '3. Für die Anmeldung braucht PnP.PowerShell eine App-Registrierung in Entra ID (einmal je Tenant, ggf. durch die IT):',
    '   `Register-PnPEntraIDAppForInteractiveLogin -ApplicationName "CUONG OS Import" -Tenant firma.onmicrosoft.com -Interactive`.',
    '   Die angezeigte Client-ID merken.',
    '4. Eine SharePoint-Site wählen oder anlegen, auf der du Listen anlegen darfst.',
    '5. Den entpackten Ordner öffnen und ausführen:',
    '   `./Import-CuongOs.ps1 -SiteUrl https://firma.sharepoint.com/sites/meine-site -ClientId <Client-ID>`',
    '',
    'Das Skript legt die Listen an, ergänzt fehlende Spalten, schreibt alle Einträge, setzt danach die Verknüpfungen (Lookups) und lädt die Anlagen hoch.',
    'Erneut ausführen ist sicher: Einträge werden über die Spalte **ForgeId** wiedererkannt und aktualisiert, nicht verdoppelt.',
    'Einträge, die in CUONG OS gelöscht wurden, bleiben in SharePoint stehen.',
    '',
    '## Unterschiede zu CUONG OS',
    '',
  ];
  if (!schema.losses.length) lines.push('Keine – alle Felder haben eine passende Spalte.');
  for (const l of schema.losses) lines.push(`- **${l.table} › ${l.field}:** ${l.note}`);
  lines.push('- Automationen, Ansichten, Dashboards und Berechtigungen werden nicht übertragen (in SharePoint z. B. über Power Automate und Listenansichten).');
  lines.push('- Ab 5000 Einträgen schränkt SharePoint Ansichten ein (Schwellenwert der Listenansicht); ForgeId ist dafür indiziert.');
  if (stats.truncated) lines.push(`- ${stats.truncated} Titel waren länger als ${SP_TEXT_MAX} Zeichen und wurden gekürzt.`);
  if (stats.missingFiles) lines.push(`- ${stats.missingFiles} Dateien fehlten auf diesem Gerät und sind nicht im Paket.`);
  lines.push('', '## Inhalt', '', '- `schema.json` – Listen und Spalten (Namen aus den IDs von CUONG OS)', '- `data/*.csv` – ein Eintrag je Zeile, Werte in fester Schreibweise für das Skript (nicht für Excel gedacht: Werte mit „=“ werden nicht maskiert)', '- `files/` – Anlagen', '- `Import-CuongOs.ps1` – liest nur diesen Ordner; enthält keine Daten und keine Zugangsdaten', '');
  return lines.join('\n');
}

/**
 * Festes Skript (PnP.PowerShell, PowerShell 7). Es enthält keine Daten: Namen und Werte kommen aus schema.json und den CSV-Dateien,
 * damit nichts aus den Einträgen als Code ausgeführt werden kann.
 */
export const SHAREPOINT_SCRIPT = String.raw`<#
  CUONG OS -> SharePoint (ADR-0095)
  Liest schema.json, data/*.csv und files/ aus diesem Ordner und legt die Listen auf der angegebenen Site an.
  Voraussetzung: PowerShell 7 und PnP.PowerShell (Install-Module PnP.PowerShell -Scope CurrentUser).
  Aufruf: ./Import-CuongOs.ps1 -SiteUrl https://firma.sharepoint.com/sites/xyz -ClientId <Client-ID>
#>
param(
  [Parameter(Mandatory = $true)][string]$SiteUrl,
  [string]$ClientId
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$inv = [System.Globalization.CultureInfo]::InvariantCulture
$schema = Get-Content -Raw -Encoding UTF8 -Path (Join-Path $root 'schema.json') | ConvertFrom-Json
if ($schema.format -ne 'cuong.sharepoint' -or $schema.version -ne 1) { throw 'Unbekanntes Paketformat - bitte ein neueres Skript verwenden.' }

if ($ClientId) { Connect-PnPOnline -Url $SiteUrl -Interactive -ClientId $ClientId } else { Connect-PnPOnline -Url $SiteUrl -Interactive }

function Get-CuongList($l) { Get-PnPList -Identity $l.url -ErrorAction SilentlyContinue }
function Test-Field($list, [string]$name) { $null -ne (Get-PnPField -List $list -Identity $name -ErrorAction SilentlyContinue) }

# 1. Listen und Spalte ForgeId
foreach ($l in $schema.lists) {
  $list = Get-CuongList $l
  if (-not $list) {
    Write-Host ('Liste anlegen: ' + $l.title)
    $list = New-PnPList -Title $l.title -Url $l.url -Template GenericList -OnQuickLaunch
  }
  Set-PnPField -List $list -Identity 'Title' -Values @{ Title = $l.titleField.displayName } | Out-Null
  if (-not (Test-Field $list 'ForgeId')) {
    Add-PnPField -List $list -DisplayName 'ForgeId' -InternalName 'ForgeId' -Type Text | Out-Null
    Set-PnPField -List $list -Identity 'ForgeId' -Values @{ Indexed = $true } | Out-Null
  }
}

# 2. Spalten (Lookups zuletzt, ihre Ziellisten gibt es jetzt)
foreach ($pass in 1, 2) {
  foreach ($l in $schema.lists) {
    $list = Get-CuongList $l
    foreach ($f in $l.fields) {
      $isLookup = $f.type -like 'Lookup*'
      if (($pass -eq 1) -eq $isLookup) { continue }
      if (Test-Field $list $f.internalName) { continue }
      Write-Host ('  Spalte ' + $l.title + ' > ' + $f.displayName)
      switch ($f.type) {
        { $_ -in 'Lookup', 'LookupMulti' } {
          $target = Get-PnPList -Identity $f.lookupList
          $multi = if ($f.type -eq 'LookupMulti') { ' Mult="TRUE"' } else { '' }
          $dn = [System.Security.SecurityElement]::Escape($f.displayName)
          $xml = '<Field Type="' + $f.type + '" DisplayName="' + $dn + '" Name="' + $f.internalName + '" StaticName="' + $f.internalName + '" List="{' + $target.Id + '}" ShowField="Title"' + $multi + ' />'
          Add-PnPFieldFromXml -List $list -FieldXml $xml | Out-Null
        }
        { $_ -in 'Choice', 'MultiChoice' } {
          $choices = @($f.choices)
          if ($choices.Count) { Add-PnPField -List $list -DisplayName $f.displayName -InternalName $f.internalName -Type $f.type -Choices $choices -AddToDefaultView | Out-Null }
          else { Add-PnPField -List $list -DisplayName $f.displayName -InternalName $f.internalName -Type $f.type -AddToDefaultView | Out-Null }
        }
        'DateOnly' {
          Add-PnPField -List $list -DisplayName $f.displayName -InternalName $f.internalName -Type DateTime -AddToDefaultView | Out-Null
          Set-PnPField -List $list -Identity $f.internalName -Values @{ DisplayFormat = 0 } | Out-Null
        }
        'Number' {
          Add-PnPField -List $list -DisplayName $f.displayName -InternalName $f.internalName -Type Number -AddToDefaultView | Out-Null
          if ($f.percent) { Set-PnPField -List $list -Identity $f.internalName -Values @{ ShowAsPercentage = $true } | Out-Null }
        }
        default { Add-PnPField -List $list -DisplayName $f.displayName -InternalName $f.internalName -Type $f.type -AddToDefaultView | Out-Null }
      }
    }
  }
}

function Convert-CuongValue($f, [string]$v) {
  if ([string]::IsNullOrEmpty($v)) { return $null }
  switch ($f.type) {
    'Number' { return [double]::Parse($v, $inv) }
    'Currency' { return [double]::Parse($v, $inv) }
    'Boolean' { return $v -eq 'true' }
    'DateOnly' { return [datetime]::ParseExact($v, 'yyyy-MM-dd', $inv) }
    'DateTime' { return [datetimeoffset]::Parse($v, $inv).UtcDateTime }
    'MultiChoice' { return [string[]]@($v | ConvertFrom-Json) }
    default { return $v }
  }
}

# 3. Vorhandene Einträge über ForgeId wiedererkennen
$map = @{}
foreach ($l in $schema.lists) {
  foreach ($i in Get-PnPListItem -List (Get-CuongList $l) -PageSize 2000 -Fields 'ForgeId') {
    $fid = $i['ForgeId']
    if ($fid) { $map[[string]$fid] = $i.Id }
  }
}

# 4. Einträge schreiben (ohne Lookups)
$added = 0; $updated = 0
$rowsOf = @{}
foreach ($l in $schema.lists) {
  $list = Get-CuongList $l
  $rows = @(Import-Csv -Path (Join-Path $root $l.csv) -Encoding UTF8)
  $rowsOf[$l.url] = $rows
  Write-Host ($l.title + ': ' + $rows.Count + ' Eintraege')
  foreach ($r in $rows) {
    $values = @{ Title = $r.Title; ForgeId = $r.ForgeId }
    foreach ($f in $l.fields) {
      if ($f.type -like 'Lookup*') { continue }
      $values[$f.internalName] = Convert-CuongValue $f $r.($f.internalName)
    }
    if ($map.ContainsKey($r.ForgeId)) { Set-PnPListItem -List $list -Identity $map[$r.ForgeId] -Values $values | Out-Null; $updated++ }
    else { $item = Add-PnPListItem -List $list -Values $values; $map[$r.ForgeId] = $item.Id; $added++ }
  }
}

# 5. Verknuepfungen und Anlagen
$files = 0
foreach ($l in $schema.lists) {
  $list = Get-CuongList $l
  $lookups = @($l.fields | Where-Object { $_.type -like 'Lookup*' })
  foreach ($r in $rowsOf[$l.url]) {
    $id = $map[$r.ForgeId]
    if ($lookups.Count) {
      $values = @{}
      foreach ($f in $lookups) {
        $v = $r.($f.internalName)
        if ($f.type -eq 'Lookup') { $values[$f.internalName] = if ($v -and $map.ContainsKey($v)) { $map[$v] } else { $null } }
        else { $values[$f.internalName] = [int[]]@(@(if ($v) { $v | ConvertFrom-Json }) | Where-Object { $map.ContainsKey($_) } | ForEach-Object { $map[$_] }) }
      }
      Set-PnPListItem -List $list -Identity $id -Values $values | Out-Null
    }
    if ($l.attachments -and $r._Files) {
      $item = Get-PnPListItem -List $list -Id $id
      $existing = @(Get-PnPProperty -ClientObject $item -Property AttachmentFiles | ForEach-Object { $_.FileName })
      foreach ($p in @($r._Files | ConvertFrom-Json)) {
        $name = Split-Path -Leaf $p
        if ($existing -contains $name) { continue }
        Add-PnPListItemAttachment -List $list -Identity $id -Path (Join-Path $root $p) | Out-Null
        $files++
      }
    }
  }
}
Write-Host ('Fertig: ' + $added + ' neu, ' + $updated + ' aktualisiert, ' + $files + ' Anlagen hochgeladen.')
`;
