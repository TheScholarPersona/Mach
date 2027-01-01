# Stage 05 – Abschließen

## Inputs
- Grüner Lauf aus Stage 04.
- Sitzungsvorgaben: Arbeits-Branch, Attribution der Commits.

## Ablauf
1. **Release-Dateien** aktualisieren (nur wenn sich Produkt, Katalog oder Relay geändert haben):
   ```bash
   cp apps/forge-web/dist/cuong-os.html release/ && cp catalog/dist/feature-katalog.html release/ \
     && cp tools/forge-apple/apple-bridge.mjs release/cuong-os-apple.mjs \
     && cp apps/forge-server/dist/cuong-os-server.mjs release/ \
     && cmp tools/forge-relay/relay.mjs release/cuong-os-relay.mjs && cmp tools/forge-sync/sync-server.mjs release/cuong-os-sync.mjs \
     && (cd release && sha256sum cuong-os.html feature-katalog.html cuong-os-relay.mjs cuong-os-sw.js cuong-os-sync.mjs cuong-os-sync.plist cuong-os-apple.mjs cuong-os-server.mjs cuong-os-server.plist > SHA256SUMS)
   ```
2. **Commit** mit deutscher Betreffzeile („Bereich: was“ + ADR-Nummer), Text mit dem Warum. Attribution laut Sitzungsvorgabe.
   Keine Modellkennungen und keine persönlichen Daten in Commits oder Dateien. Vorher `git status` und `git diff --cached` prüfen.
3. **Push** nur auf den vorgegebenen Branch; kein Force-Push, kein Rebase, kein Pull Request ohne Auftrag.
4. **CI** prüfen: `gh api repos/{owner}/{repo}/commits/{sha}/check-runs`. Rot → neuer Funktionsschritt „Fehlerbehebung“.
5. **Bericht** an den Anwender auf Deutsch: was gebaut wurde, wie man es nutzt, Grenzen, Prüfergebnis (Tests, Features, CI), Commit.
   Die neue `release/cuong-os.html` übergeben.

## Outputs
- Commit auf dem Branch, aktualisiertes `release/` mit stimmigen `SHA256SUMS`, Bericht.

## Verify
- `node tools/check-docs.mjs` ist erfolgreich (prüft auch `release/SHA256SUMS`; die CI wiederholt das).
- Der Bericht nennt Fehlschläge und ausgelassene Schritte offen.

## Review Gate
- Mergen, Freigeben oder Veröffentlichen außerhalb des Branches nur auf ausdrücklichen Auftrag.
