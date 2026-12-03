# ADR-0029: Verschlüsselte Backups im Format age; keine lokale Datenbankverschlüsselung

- **Status:** Akzeptiert (Anwender, 2026-11-30: Passwort **und** Schlüssel anbieten; F4 verzichten). Gerätetest S4b steht aus – bei Speicherproblemen scrypt 2¹⁷ (Punkt „Folgen“).
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Konkretisiert:** [ADR-0017](0017-backup-format.md) (Backup-Format, Verschlüsselung „vorläufig bis Spike S4“), Dokument 07 §3
- **Grundlage:** [Spike S4](../spikes/S4-verschluesselung.md)
- **Umkehrkosten:** mittel (verschlüsselte Backups in Umlauf; Format ist aber offener Standard)

## Entscheidung

1. Ein verschlüsseltes Backup ist das unveränderte Backup-Paket (`.forgebackup`), verschlüsselt im Format **age** (v1): Endung `.forgebackup.age`.
   Entschlüsseln ohne FORGE mit jedem age-Werkzeug (`age -d`, `rage -d`, pyrage), danach wie ein normales Backup lesbar.
2. Bibliothek: `age-encryption` (typage, BSD-3-Clause, Abhängigkeiten `@noble/*`/`@scure/base`, MIT). Kein eigenes Kryptoformat.
3. Zwei Schutzarten je Arbeitsbereich (Einstellung): **Passwort** (scrypt 2¹⁸ nach age-Standard; FORGE speichert nichts) oder **Schlüssel** (X25519; FORGE speichert nur den öffentlichen Teil).
   Einschalten nur nach Probe (Passwort zweimal / gespeicherten Schlüssel wieder einfügen). Unverschlüsselte Backups bleiben wählbar.
4. Vergessenes Passwort bzw. verlorener Schlüssel = Datenverlust des betroffenen Backups; keine Hintertür.
5. Die lokale Datenbank wird **nicht** zusätzlich verschlüsselt (F4 entfällt): Schutz im Ruhezustand durch die Gerätverschlüsselung des Betriebssystems.

## Begründung

Siehe Spike S4: offener Standard mit unabhängigen Implementierungen (Gegenprobe mit rage bestanden), gestreamt und authentifiziert, ausreichend schnell (≈ 100 MB/s auf dem Server).
F4 würde den SQLite-Kern gegen eine Variante ohne geklärte Lizenz/Pflege tauschen und bei vergessenem Passwort alle Daten gefährden – bei geringem Zusatznutzen gegenüber der Gerätverschlüsselung.

## Folgen

- `forge.html` wächst um ≈ 145 KB.
- [ANNAHME] Safari auf iPhone/iPad verkraftet scrypt 2¹⁸ (≈ 256 MiB); sonst 2¹⁷.
- Schuld D2 (Dokument 12) wird mit der Umsetzung von F3 geschlossen.
