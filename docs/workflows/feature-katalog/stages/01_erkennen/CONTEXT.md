# Stage 01 – Erkennen

## Inputs
- Layer 4: Code. Gelesen werden nur die Quellen, die die Erkennung nutzt:
  - `apps/forge-web/src/worker/protocol.ts` (Dienstmethoden);
  - `packages/app-service/src/types.ts` (Commands, Ereignisse);
  - `apps/forge-web/src/main.ts` (Seiten).
- Layer 3: `catalog/catalog.yaml` (welcher Bereich besitzt was: `owns`).

## Ablauf
- `node tools/feature-catalog/cli.mjs discover` listet alle Bestandteile: `api`, `commands`, `events`, `routes`.
- `node tools/feature-catalog/cli.mjs check --hints` (statisch, ohne Berichte) meldet:
  - `UNOWNED`: kein Bereich besitzt den Bestandteil;
  - `UNASSIGNED`: kein Feature nennt ihn;
  - `UNKNOWN_*`: das Feature verweist auf etwas, das es nicht mehr gibt.
- Nichts von Hand ergänzen. Diese Stage ist rein mechanisch.

## Outputs
- Liste der Bestandteile mit Meldung (Konsolenausgabe). Sie ist der Arbeitsauftrag für Stage 02.

## Verify
- Jede gemeldete Lücke hat einen Grund im Code (neue Methode, neue Seite, entfernte Funktion).

## Review Gate
- Keines; weiter zu Stage 02. Ohne Meldung und ohne neue Funktion endet der Workflow hier.
