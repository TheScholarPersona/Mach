# Stage 02 – Umsetzen

## Inputs
- Plan aus Stage 01.
- [05 Module und Schnittstellen](../../../../architecture/05-module-und-schnittstellen.md) §2 (Paketgrenzen).
- Nur die Quelldateien, die der Plan nennt, und ihre Tests.

## Ablauf
- **Kern zuerst** (`packages/*`): reine Funktionen, SQL nur in `packages/data-engine`, Datenänderungen nur als Command in einer
  Transaktion mit Journal (bei Importen über `importData`).
- **Neue Dienstmethode:** `packages/app-service/src/service.ts` → Export in `index.ts` → `packages/rpc/src/protocol.ts` →
  `packages/rpc/src/core.ts` (gilt für Worker und Anwendungsserver) → Aufruf in der UI.
- **UI** (`apps/forge-web/src/ui/`): DOM nur über `el()` und `textContent`, kein `innerHTML` mit Daten. Jeder sichtbare Text als
  `__('Deutscher Text', {params})`. Deutsche Texte nicht nachträglich umformulieren, denn E2E prüft sie wörtlich.
- **Vorlage:** `schema/templates/<name>.forgetemplate.json`, in `apps/forge-web/src/templates/index.ts` registrieren, Beispieldaten mit
  Beispiel-IDs.
- **Schema geändert:** `pnpm gen` und den erzeugten Validator mitcommitten.
- **Tests:** Vitest im Paket (`packages/<paket>/test/*.test.ts`), sprechende deutsche Testnamen, denn sie sind die Katalognachweise.
  Browserlauf als Block in `tests/e2e/forge-web.e2e.mjs`, Meldungen im Muster `'<Bereich>: <was fehlt>'`.

## Outputs
- Code, Vitest-Tests, E2E-Block.

## Verify
- `pnpm vitest run <testdatei>` und `pnpm typecheck` grün.
- Keine veröffentlichten Migrationen, Upgrader oder Fixtures geändert (Regel 8).
- Keine Zugangsdaten, kein `eval`/`new Function`.

## Review Gate
- Keines; weiter zu Stage 03.
