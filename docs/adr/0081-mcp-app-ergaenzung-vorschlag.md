# ADR-0081: Ergänzung bestehender Apps als Vorschlag über MCP

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (eine Vorschlagsart, zwei Dienstmethoden, drei MCP-Einträge; nutzt den Schalter aus ADR-0080)
- **Erweitert:** ADR-0080 (neue Apps als Vorschlag), ADR-0078 (KI-Entwurf, Ergänzung im Studio), ADR-0009 (Migrationsplaner)

## Kontext

ADR-0080 ließ offen, dass die KI eine bestehende App ergänzt. Im Studio gibt es das schon („Mit KI ergänzen …“,
ADR-0078): Der Normalisierer baut auf der vorhandenen Definition auf, fügt nur hinzu und ändert nichts.

## Entscheidung

1. [FEST] **Welche Apps:** Nur Apps, von denen mindestens eine Tabelle für die REST-API freigegeben ist, und nur bei
   eingeschaltetem „KI darf neue Apps vorschlagen“. Der Dienst prüft das (`aiExtensionBase`); sonst `bridge.not_granted`
   mit der Liste der möglichen Apps bzw. `proposal.app_drafts_off`. Die Struktur anderer Apps bleibt verborgen.
2. [FEST] **MCP:** Werkzeug `app_struktur_lesen` (App im Entwurfsformat, Namen statt IDs), `app_entwurf_pruefen` mit
   optionalem `app` (Prüfung als Ergänzung) und `app_ergaenzung_vorschlagen` (app, entwurf, begruendung).
   Dazu die Ressource `cuong-os://app/{app}/struktur` und der Prompt `app_ergaenzen` (app, wunsch).
3. [FEST] **Bauen im Kern:** Die CUONG-OS-Seite baut mit `aiExtensionProposal` (studio-core) auf `startDraft` der aktiven
   Definition (nächste Revision). Ein Entwurf mit Problemen wird abgelehnt, einer ohne Neues ebenso
   (`aidraft.nothing_new`). Die Übersicht zeigt nur das Neue.
4. [FEST] **Nur Hinzufügen:** Der Dienst plant die Migration. Nur Pläne ohne Fehler, mit mindestens einem Schritt und
   ausschließlich sicheren Schritten werden angenommen (`proposal.not_additive`, `proposal.nothing_new`).
   Gespeichert wird die Definition mit `baseRevision`.
5. [FEST] **Freigabe:** nur Designer. Ausgeführt wird nur, wenn die aktive Revision noch `baseRevision` ist
   (`proposal.app_changed`) und kein Studio-Entwurf offen ist (`proposal.studio_draft`). Veröffentlicht wird wie im
   Studio über die Migration (Schnappschuss vorher, wenn verfügbar), Akteur `api:<agent>`, Quelle `ai`.
6. [EMPFEHLUNG] Kein Rückgängig für die Veröffentlichung; wie im Studio hilft der Schnappschuss.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Ergänzung als Studio-Entwurf ablegen | überschreibt ggf. einen offenen Entwurf; der Mensch müsste ins Studio wechseln |
| Auch Ändern und Löschen erlauben | verlustbehaftete Schritte brauchen eine bewusste Bestätigung im Studio |
| Alle Apps ergänzbar | gäbe der KI Einblick in Apps, die der Mensch nicht freigegeben hat |

## Folgen

- Positiv: Die KI erweitert eine App im Gespräch; der Mensch sieht genau, was neu hinzukommt, und gibt mit einem Klick frei.
- Negativ: Ändert sich die App vor der Freigabe, muss die KI neu vorschlagen.
