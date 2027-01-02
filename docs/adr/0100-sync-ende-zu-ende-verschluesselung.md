# ADR-0100: Ende-zu-Ende-Verschlüsselung des Syncs

- **Status:** Vorgeschlagen, ohne Termin zurückgestellt durch [ADR-0114](0114-versionsplan-2027-drei-spruenge.md) und kein Kriterium mehr für 1.0 (Anwender, 2026-12-20: Verschlüsselung ist **wählbar, nicht Pflicht**; Fragen 2 und 3 unter „Zu entscheiden“ stehen aus)
- **Präzisiert:** ADR-0099 Punkt 4 – „Der Sync ist Ende-zu-Ende-verschlüsselt“ heißt: Die Verschlüsselung ist verfügbar und nachgewiesen, nicht für jeden Raum vorgeschrieben
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-20
- **Ergänzt:** ADR-0082 (beantwortet dessen offenen Punkt 10, Teil „Ende-zu-Ende-Verschlüsselung“), ADR-0083
- **Umkehrkosten:** mittel (verschlüsselte Räume liegen auf dem Server; ein Wechsel des Verfahrens heißt: neuer Raum, alles neu hochladen)

## Kontext

Der Sync-Server (ADR-0082) speichert heute die Operationen und Dateien im Klartext:

- Wer den Mac mini, seine Festplatte, ein Backup des Server-Datenordners oder den Zugangsschlüssel (Bearer) hat, liest alle Einträge, Definitionen und Anhänge.
- Tailscale schützt den Transport, nicht die Ablage.
- ADR-0099 macht die Verschlüsselung zur Voraussetzung für 1.0.

## Bedrohungsmodell

| Angreifer oder Ereignis | Soll geschützt sein? |
| --- | --- |
| Jemand liest den Server-Datenordner oder dessen Backup (Diebstahl, Fehlkonfiguration, Cloud-Kopie) | **ja**: nur Chiffrat |
| Jemand kennt den Zugangsschlüssel (Bearer) des Servers | **ja**: kann lesen und hochladen, aber nichts entschlüsseln und nichts unbemerkt einschleusen |
| Der Server-Prozess ist kompromittiert und manipuliert Antworten | **teilweise**: Fälschen und Vertauschen wird erkannt; Zurückhalten oder Löschen von Operationen nicht (Verfügbarkeit, siehe Folgen) |
| Ein Gerät mit entsperrter CUONG-OS-Datenbank ist kompromittiert | **nein**: Das Gerät hat den Schlüssel und den Klartext. Schutz im Ruhezustand durch die Geräteverschlüsselung (ADR-0029 Punkt 5) |
| Metadaten: Anzahl, Größe und Zeitpunkt von Operationen, op_id, Raumname | **nein**: bleiben sichtbar, sind für die Funktion des Servers nötig |

## Entscheidung (Vorschlag)

1. **Raumschlüssel.** Jeder verschlüsselte Raum hat einen zufälligen 256-Bit-Schlüssel, den das erste Gerät erzeugt.
   - Daraus leitet HKDF-SHA256 drei Teilschlüssel ab: Operationen (AES-256-GCM), Dateien (AES-256-GCM) und Dateinamen (HMAC-SHA256).
   - Alles läuft über WebCrypto, ohne neue Abhängigkeit. Die Kryptografie liegt in `app-service` hinter einem Port; der Kern bleibt frei von Browser-APIs.
   - Das Format ist eine Hülle um Standardverfahren (AEAD), kein eigenes Verschlüsselungsverfahren.
2. **Operationen.** Statt der Klartext-Operation lädt das Gerät `{ opId, sealed: { v: 1, iv, ct } }` hoch.
   - `ct` ist die mit AES-256-GCM verschlüsselte vollständige Operation (mit `kind`, `hlc`, Gerät und Nutzdaten).
   - Der Nonce `iv` hat 96 Bit und ist zufällig.
   - Zusätzliche authentifizierte Daten: `cuong-os-sync/1|<raum>|<opId>`.
   - Beim Entschlüsseln prüft das Gerät, dass die `opId` im Klartext der Hülle entspricht; abweichende oder nicht entschlüsselbare Operationen werden zurückgestellt und im Systemzustand gemeldet, nie angewendet.
3. **Dateien.**
   - Der Server-Name einer Datei ist `HMAC(Namensschlüssel, SHA-256 des Klartexts)`, wieder 64 Hexzeichen. Gleiche Dateien bleiben so auf allen Geräten gleich benannt, ohne dass der Server den Inhalts-Hash erfährt.
   - Inhalt und MIME-Typ werden zusammen mit AES-256-GCM verschlüsselt. Der Server sieht nur `application/octet-stream` und die Größe.
   - Nach dem Herunterladen prüft das Gerät Authentizität und den SHA-256 des Klartexts.
   - Die Obergrenze von 100 MB je Datei (MAX_FILE_BYTES) erlaubt Verschlüsseln in einem Stück.
4. **Server.** Er bleibt „dumm“ und ohne Abhängigkeiten.
   - Ein Raum wird beim ersten Hochladen als verschlüsselt (Kopfzeile `X-Forge-Sealed: 1`) oder als Klartext markiert (`raum.json`).
   - Gemischtes Hochladen lehnt er mit 409 ab.
   - In verschlüsselten Räumen prüft er die Form `{ opId, sealed }` statt `hlc` und `kind`. Den SHA-256 einer Datei kann er dort nicht prüfen; das übernimmt das Gerät.
   - Protokollversion und Endpunkte bleiben gleich.
5. **Gerätebeitritt.**
   - Ein neues Gerät tritt mit Adresse, Raum, Zugangsschlüssel und Raumschlüssel bei.
   - Der Raumschlüssel erscheint als Text `cuongos-raum-1-…` (Base64url mit Prüfsumme, damit Tippfehler auffallen).
   - Er wird angezeigt beim Einschalten und unter „Synchronisation → Raumschlüssel zeigen“. Das geht nur für Designer und erst nach Bestätigung.
   - Übertragen wird er per Kopieren und Einfügen, AirDrop oder Passwörter-App. QR-Code siehe „Zu entscheiden“.
   - Ein falscher Raumschlüssel fällt beim ersten Abruf auf (Entschlüsselung scheitert). Dann wird nichts angewendet, und die Meldung lautet „Raumschlüssel passt nicht“.
6. **Umstieg bestehender Räume.**
   - Verschlüsselung einschalten heißt: neuer Raumname mit neuem Schlüssel.
   - Das erste Gerät lädt **alle** synchronisierten Journal-Einträge hoch, eigene und empfangene; der Server erkennt Doppeltes an der op_id.
   - Weitere Geräte wechseln mit dem Raumschlüssel auf den neuen Raum.
   - Der alte Klartext-Raum wird danach auf dem Server gelöscht. Der Server bekommt dafür ein Kommando `--raum-loeschen <raum>`, das nur am Server selbst läuft, nicht über das Netz.
   - [FEST] **Verschlüsselung ist wählbar** (Anwender, 2026-12-20). Klartext-Räume bleiben dauerhaft nutzbar, auch nach 1.0.
   - Beim Einrichten eines neuen Raums ist „Ende-zu-Ende verschlüsseln“ vorausgewählt [EMPFEHLUNG] und lässt sich abwählen.
   - Der Systemzustand zeigt bei einem Klartext-Raum einen Hinweis (Info, keine Warnung) „Sync unverschlüsselt – der Server sieht die Inhalte“.
7. **Schlüsselverlust.**
   - Der Raumschlüssel liegt in den Arbeitsbereich-Einstellungen jedes beteiligten Geräts und damit in jedem Backup der Datenbank. Ein verschlüsseltes Backup (ADR-0029) schützt ihn mit.
   - Gehen alle Geräte und Backups verloren, ist der Serverinhalt unlesbar. Die Daten liegen aber ohnehin auf den Geräten (local-first); der Server ist nur Vermittler.
   - Weg zurück: neuen Raum mit neuem Schlüssel anlegen (Punkt 6). Eine Hintertür gibt es nicht.
8. **Schlüsselwechsel** (Gerät verloren oder Schlüssel geteilt): wie Punkt 6, also neuer Raum, alles neu hochladen, alte Geräte bekommen den neuen Schlüssel nicht. Rechte je Gerät bleiben [OFFEN] (ADR-0082 Punkt 10).

## Alternativen

| Alternative | Warum nicht |
| --- | --- |
| age (wie Backups, ADR-0029) je Operation | ≈ 200 Byte Kopf je Operation; age authentifiziert keine Absender, Fälschen wäre mit dem öffentlichen Schlüssel möglich |
| Schlüssel aus einem Passwort (scrypt) | Passwörter sind schwächer als 256 Zufallsbits; scrypt 2¹⁸ auf dem iPhone bei jedem Start ist teuer |
| Schlüssel je Gerät mit X25519-Austausch | Rechte je Gerät und Widerruf ohne Raumwechsel – deutlich mehr Protokoll; für einen Anwender mit wenigen Geräten nicht nötig |
| Nur Server-Datenordner verschlüsseln (FileVault, verschlüsseltes Volume) | Schützt nicht gegen Zugangsschlüssel, laufenden Server oder Backups des Ordners |
| Gar nicht verschlüsseln, nur Tailscale | Schützt die Ablage auf dem Server nicht; bleibt als Wahl je Raum erhalten (Punkt 6) |

## Folgen

- Automationen bei geschlossener App auf dem Server sind in verschlüsselten Räumen ausgeschlossen, weil er keine Inhalte sieht. Für Klartext-Räume wären sie denkbar, bleiben aber zurückgestellt (ADR-0099 Punkt 3).
- [FEST] Fälschen, Vertauschen und Einschleusen von Operationen und Dateien werden erkannt. **Zurückhalten** und **Löschen** durch einen kompromittierten Server nicht; die Geräte behalten ihre Daten, ein Raumwechsel stellt den Abgleich wieder her.
- [ANNAHME] Der Raumschlüssel ist Teil des Datenbank-Backups (Arbeitsbereich-Einstellungen). Ein Test bei der Umsetzung belegt das.
- [ANNAHME] Bei Zufalls-Nonces von 96 Bit und weniger als 2³² Operationen je Raumschlüssel ist eine Kollision vernachlässigbar.
- Nachweise bei der Umsetzung:
  - Vitest: Server sieht keinen Klartext; vertauschte, veränderte und fremde Operationen werden zurückgestellt.
  - Umstieg eines bestehenden Raums.
  - E2E mit zwei Geräten.
  - Gerätetest, Teil G (kommt mit 0.8 in `docs/geraetetest-0.7.md`).

## Zu entscheiden [OFFEN]

1. ~~Verschlüsselung Pflicht ab 1.0?~~ **Entschieden (2026-12-20): nein, wählbar je Raum** (Punkt 6).
2. **QR-Code beim Gerätebeitritt?**
   - Ein QR-Code braucht eine Bibliothek zum Erzeugen (≈ 20 KB).
   - Zum Einlesen reicht auf dem iPhone die Kamera-App mit Live-Text; ein eigener Scanner wäre deutlich größer.
   - Vorschlag: zuerst nur Text, QR-Code später.
3. **Zugangsschlüssel und Raumschlüssel zu einem „Beitrittscode“ zusammenfassen?** Bequemer, aber ein einziges Geheimnis für Server und Inhalt. Vorschlag: getrennt lassen.
