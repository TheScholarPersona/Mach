# Stage 03 – Dokumentieren

## Inputs
- Änderungen und Testnamen aus Stage 02.
- `docs/adr/0000-vorlage.md`, letzte ADR als Formatbeispiel.
- Betroffener Katalogbereich `catalog/features/<bereich>.yaml` und `catalog/catalog.yaml`.

## Ablauf
1. **ADR** `docs/adr/NNNN-<thema>.md` nach Vorlage (Status, Kategorie, Datum, Umkehrkosten, Kontext, Entscheidung, Alternativen,
   Konsequenzen, Überprüfung); Aussagen mit [FEST]/[EMPFEHLUNG]/[ANNAHME]/[OFFEN]. Eine Zeile in `docs/adr/README.md`.
   Bestehende ADRs nicht umschreiben, sondern ersetzen.
2. **Katalog:** nach dem [Workflow „Feature-Katalog“](../../../feature-katalog/CONTEXT.md) (Erkennen → Beschreiben → Belegen →
   Prüfen → Veröffentlichen). Feature in `catalog/features/<bereich>.yaml` mit usage, rules, technical, acceptance, evidence.
   - `evidence.test` = Vitest-Testname exakt bzw. E2E-Meldung ohne Präfix.
   - Neue Dienstmethoden in **beide** Listen: `owns.api` des Bereichs in `catalog/catalog.yaml` **und** `technical.api` des Features.
3. **Hilfe:** Thema oder Punkt in `apps/forge-web/src/ui/help.ts`.
4. **Übersetzung:** jeder neue `__()`-Text in `apps/forge-web/src/i18n/en.json`. Die Datei bleibt nach Schlüssel sortiert
   (Einrückung 1, UTF-8 ohne Escapes, Zeilenumbruch am Ende). Prüfen mit `node tools/check-i18n.mjs`.
5. **Release-Text:** Absatz in `release/README.md` für Anwender (was, wo, Grenzen).
6. Neuer Themenbereich: Zeile in `docs/README.md` und Routing in `docs/CONTEXT.md`.

## Outputs
- ADR + README-Zeile, Katalogeintrag, Hilfe, `en.json`, `release/README.md`.

## Verify
- `node tools/check-i18n.mjs` meldet keine fehlenden Texte.
- `node tools/check-docs.mjs`: ADR-Zeile vorhanden, Links und Pfade stimmen.
- `pnpm catalog:check` nach einem Testlauf ohne Fehler (UNASSIGNED, fehlender Nachweis).

## Review Gate
- Keines; weiter zu Stage 04.
