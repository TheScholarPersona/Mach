# ADR-0006: Stabile IDs, getrennt von Keys und Labels

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (stabile IDs: [FEST], Handover §7)
- **Datum:** 2026-11-28
- **Umkehrkosten:** sehr hoch

## Kontext

IDs stehen in Daten, Verweisen, Formeln, Backups und auf mehreren Geräten. Offline-Anlage auf mehreren Geräten darf nicht kollidieren. Das Beispiel im Handover verwendet lesbare IDs (`vehicles`).

## Entscheidung

- **Datensätze:** UUIDv7 (zeitlich sortierbar, global eindeutig), als TEXT in kanonischer Kleinschreibung.
- **Definitionselemente:** `<präfix>_<10–26 Zeichen [0-9a-z]>`, zufällig erzeugt (≥ 50 Bit Zufall), z. B. `fld_3n9v0r2k1a`.
- **Key:** lesbarer, änderbarer Bezeichner (`^[a-z][a-z0-9_]{0,47}$`), eindeutig im Geltungsbereich; für Formel-Quelltext, Export, lesbare Views.
- **Label/Name:** reine Anzeige.
- IDs werden nie geändert und nie wiederverwendet. Physische Namen leiten sich nur aus IDs ab.
- Beim Import kollidierender IDs werden alle IDs konsistent neu vergeben.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Lesbare IDs aus Labels | Kollisionen offline; Druck zur Umbenennung |
| Autoinkrement-Ganzzahlen | kollidieren bei Mehrgeräte-Anlage |
| UUIDv4 für Datensätze | nicht sortierbar, schlechtere Index-Lokalität |

## Konsequenzen

Physische SQLite-Namen sind nicht sprechend → lesbare Views gleichen das aus.
