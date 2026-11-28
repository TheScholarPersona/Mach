# FORGE – Vorschau als einzelne HTML-Datei

`forge.html` ist der reproduzierbare Build aus `apps/forge-web` (`pnpm build`); Prüfsumme in `SHA256SUMS`.

**So nutzen:**
- **MacBook:** im Ordner `npx serve release` ausführen und `http://localhost:3000/forge.html` in Safari öffnen.
- **iPhone/iPad:** Datei auf einen HTTPS-Webspace legen, in Safari öffnen, „Teilen → Zum Home-Bildschirm“.
- Per Doppelklick (`file://`) läuft FORGE nur im Arbeitsspeicher – Daten gehen beim Schließen verloren.

**Sicherung:** Unten auf der Seite unter „Daten & Sicherung“ → „Backup erstellen“. Auf iPhone/iPad öffnet sich
der Teilen-Dialog → „In Dateien sichern“ (z. B. iCloud Drive). Die Daten liegen sonst nur im Browserspeicher
**dieser Adresse**. Backups sind noch **unverschlüsselt** (Verschlüsselung folgt).

**Vorschau-Status:** Datenmodell kann sich bis 0.1 noch ändern; Backups bleiben lesbar (offenes Format: SQLite + JSON).
