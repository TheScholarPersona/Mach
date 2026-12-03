# ADR-0052: Produktname „CUONG OS“

- **Status:** Akzeptiert
- **Kategorie:** [FEST]
- **Datum:** 2026-12-02
- **Umkehrkosten:** gering (Anzeigetexte), technische Bezeichner bleiben unverändert

## Kontext

Der Anwender benennt das Produkt von „FORGE“ in **„CUONG OS“** um; das Logo zeigt ein „C“ statt eines „F“.
Ab 0.1 gilt die Stabilitätszusage (ADR-0049): Backups, Exporte und Vorlagen müssen in allen späteren Versionen lesbar bleiben.

## Entscheidung

1. [FEST] **Angezeigter Name** ist überall „CUONG OS“: Oberfläche, Seitentitel, Home-Bildschirm-Name, Meldungen, Hilfe, Backup-README,
   Relay-Ausgaben, Feature-Katalog und Release-Hinweise. Zusammensetzungen mit Bindestrich: „CUONG-OS-App“, „CUONG-OS-Backup“.
2. [FEST] **Technische Bezeichner bleiben**, weil gespeicherte Daten und Integrationen auf sie angewiesen sind:
   Formatnamen `forge.app`, `forge.backup`, `forge.data`, `forge.template`; Dateiendung `.forgebackup(.age)`; die Datenbrücke `window.forge`;
   Schlüssel im localStorage; Umgebungsvariablen (`FORGE_RELAY_TOKEN` u. a.); Paketnamen `@forge/*`; Ordner `apps/forge-web`;
   die Build-Datei `forge.html` (ADR-0021, CI-Prüfung).
3. [FEST] **„FORGE Studio 3.0/0.9“** bezeichnet weiterhin das Referenzprodukt der Vergleiche und wird nicht umbenannt.
4. [EMPFEHLUNG] Bestehende ADRs und Architekturdokumente werden nicht umgeschrieben (Projektregel 1); „FORGE“ bzw. „NEXUS/FORGE“ dort meint dasselbe Produkt.

## Folgen

- Backups und Exporte von 0.1 bleiben ohne Änderung lesbar (Kompatibilitäts-Test unverändert grün; das Passwort der Fixture bleibt).
- [OFFEN] Soll auch die ausgelieferte Datei anders heißen (z. B. `cuong-os.html`), braucht das ein ADR, das ADR-0021 ablöst.
