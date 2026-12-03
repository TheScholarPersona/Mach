import { forgeError, type ForgeError } from '@forge/foundation';
import type { TableModel } from './model.ts';

/** Übersetzt Engine-Fehler in stabile CUONG-OS-Fehlercodes; unbekannte Fehler werden weitergeworfen. */
export function mapSqlError(e: unknown, tm?: TableModel): ForgeError {
  const codeName = (e as { codeName?: string }).codeName ?? '';
  const msg = (e as Error).message ?? String(e);
  if (codeName === 'SQLITE_CONSTRAINT_UNIQUE' || codeName === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
    const col = /UNIQUE constraint failed: [^.]+\.(c_fld_[0-9a-z]+)/.exec(msg)?.[1];
    const field = col && tm ? tm.fields.get(col.slice(2)) : undefined;
    return forgeError('record.unique', field ? `„${field.field.label}“: Wert ist bereits vergeben` : 'Wert ist bereits vergeben', {
      details: { fieldId: field?.field.id },
    });
  }
  if (codeName === 'SQLITE_CONSTRAINT_FOREIGNKEY') return forgeError('record.reference', 'Verknüpfter Datensatz existiert nicht oder wird noch referenziert');
  if (codeName === 'SQLITE_CONSTRAINT_CHECK') return forgeError('record.check', 'Wert verletzt eine Prüfregel der Datenbank');
  if (codeName === 'SQLITE_FULL') return forgeError('storage.full', 'Speicher ist voll');
  throw e;
}
