// Ausschließlich für den Wegwerf-Arbeitsbereich des Browserlaufs.
export function studioDataFixture() {
  const table = (suffix, name) => ({
    id: 'tbl_studiotest' + suffix,
    key: suffix,
    name,
    primaryFieldId: 'fld_studiotest' + suffix,
    fields: [{ id: 'fld_studiotest' + suffix, key: 'name', label: 'Name', type: 'text' }],
  });
  const source = table('quelle', 'Quellen'),
    old = table('alt', 'Alte Ziele'),
    target = table('neu', 'Neue Ziele');
  const rel = {
    id: 'rel_studiotest01',
    kind: 'many_to_one',
    from: { tableId: source.id, fieldId: 'fld_studiotestref' },
    to: { tableId: old.id, inverseFieldId: 'fld_studiotestinv' },
    onDelete: 'restrict',
  };
  source.fields.push({ id: rel.from.fieldId, key: 'ziel', label: 'Ziel', type: 'reference', options: { relationId: rel.id } });
  source.fields.push({ id: 'fld_studiotesturl', key: 'website', label: 'Website', type: 'url' });
  old.fields.push({ id: rel.to.inverseFieldId, key: 'quellen', label: 'Quellen', type: 'reference', options: { relationId: rel.id } });
  old.fields.push({ id: 'fld_studiotestmail', key: 'email', label: 'E-Mail', type: 'email' }, { id: 'fld_studiotestcode', key: 'nummer', label: 'Kundennummer', type: 'text' });
  return {
    format: 'forge.template',
    formatVersion: 1,
    template: { name: 'Beziehungsprobe', createdAt: '2026-12-06T00:00:00.000Z' },
    definition: {
      format: 'forge.app',
      formatVersion: 1,
      app: { id: 'app_studiotest01', name: 'Beziehungsprobe', key: 'probe', revision: 1 },
      tables: [source, old, target],
      relations: [rel],
    },
    sampleData: {
      [source.id]: [{ id: 's1', values: { [source.primaryFieldId]: 'Brief', fld_studiotesturl: 'https://linktest.invalid/probe', [rel.from.fieldId]: 'a1' } }],
      [old.id]: [{ id: 'a1', values: { [old.primaryFieldId]: 'Alter Wert', fld_studiotestmail: 'eins@example.org', fld_studiotestcode: 'K001' } }, { id: 'a2', values: { [old.primaryFieldId]: 'Alter Wert', fld_studiotestmail: 'zwei@example.org', fld_studiotestcode: 'K002' } }],
      [target.id]: [{ id: 'n1', values: { [target.primaryFieldId]: 'Neuer Wert' } }],
    },
  };
}
