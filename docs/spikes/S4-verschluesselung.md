# Spike S4: Verschlüsselte Backups (F3) und lokale Verschlüsselung (F4)

- **Datum:** 2026-11-30
- **Frage:** Wie werden Backups verschlüsselt (Format, Schlüsselableitung, vergessene Passwörter)? Ist eine Verschlüsselung des ganzen Arbeitsbereichs im Browser sinnvoll machbar?
- **Code:** `spikes/s4/` (Messschritte, Gegenprobe), Gerätetest: `release/spikes/s4-geraetetest.html`
- **Status:** Messungen auf Server/Chromium abgeschlossen; **Messung auf iPhone/iPad steht aus (S4b, durch den Anwender)**.

## 1. Ausgangslage

Dokument 07 §3 und ADR-0017 legen fest: AES-256-GCM über WebCrypto mit PBKDF2 (≥ 600 000) **oder** Argon2id **oder** das offene Format **age** – „bevorzugt, wenn eine ausgereifte JS-Implementierung verfügbar ist“.
Entschlüsseln muss ohne FORGE möglich sein. Vergessene Passphrase = Datenverlust → Wiederherstellungsschlüssel zum Ausdrucken vorgesehen. Lokale Datenbank: bisher bewusst unverschlüsselt (Gerätverschlüsselung des Betriebssystems).

## 2. Kandidaten

| Baustein | Paket | Lizenz | Größe im Bundle (min / gzip) | Pflege |
|---|---|---|---|---|
| age (Format + Krypto) | `age-encryption` 0.3.1 (typage, Autor des age-Standards) | BSD-3-Clause | 144 KB / 52 KB (enthält auch Post-Quanten-Empfänger) | aktiv (2026-08); Abhängigkeiten `@noble/*`, `@scure/base` (MIT, auditiert) |
| Argon2id | `hash-wasm` 4.13.0 | MIT | 29 KB / 11 KB | aktiv (2026-11) |
| PBKDF2, AES-GCM | WebCrypto (Browser) | – | 0 | Plattform |
| SQLite mit Verschlüsselung | `@aztec-labs/sqlite3mc-wasm` 6.1.0 | **keine Angabe** | ≈ 2 MB | Firma pflegt für eigenes Produkt; 6 Hauptversionen in 3 Monaten |

## 3. Messungen (50 MB Zufallsdaten)

| Messung | Node 22 (Server) | Chromium 158 (Server) | Chromium, iPhone-Emulation (10 MB) | iPhone/iPad Safari |
|---|---|---|---|---|
| PBKDF2-SHA-256, 600 000 | 96 ms | 94 ms | 99 ms | **S4b** |
| Argon2id 64 MiB, t=3 | 248 ms | 237 ms | 282 ms | **S4b** |
| AES-256-GCM verschlüsseln / entschlüsseln | 874 / 583 MB/s | 539 / 575 MB/s | 400 / 581 MB/s | **S4b** |
| age mit Passwort (scrypt 2¹⁸ + Daten) verschl. / entschl. | 1,6 s / 1,6 s | 1,6 s / 1,6 s | 1,1 s / 1,0 s | **S4b** (≈ 256 MiB Speicher für scrypt!) |
| age mit Schlüssel (X25519), Durchsatz | 98 / 88 MB/s | 102 / 102 MB/s | 88 / 105 MB/s | **S4b** |

Weitere Ergebnisse (alle Umgebungen): Rundweg exakt, **falsches Passwort abgelehnt**, **manipulierte Datei erkannt** (Authentifizierung), Mehraufwand ≈ 13 KB je 50 MB.

**Gegenprobe ohne FORGE:** Dateien aus der JS-Implementierung wurden mit **pyrage 1.4.0** (Python-Anbindung an *rage*, eine unabhängige Rust-Implementierung) entschlüsselt – mit Passwort und mit Schlüssel; falsches Passwort abgelehnt (`spikes/s4/interop.py`). Damit ist „Entschlüsseln ohne FORGE“ mit Standardwerkzeugen belegt (`age -d`, `rage -d`, pyrage) – ein eigenes Referenzskript entfällt.

## 4. Bewertung

1. **Format** – [EMPFEHLUNG] **age**: offener Standard mit mehreren unabhängigen Implementierungen, gestreamt (64 KiB-Blöcke, große Backups ohne vollen Arbeitsspeicher möglich), authentifiziert. Eigenes AES-GCM-Format wäre schneller (WebCrypto ≈ 5×), brächte aber ein selbst definiertes Format und ein eigenes Referenzskript; der Durchsatz von age (≈ 100 MB/s auf dem Server, auf Telefonen voraussichtlich 20–50 MB/s) reicht für Backups bis in den Gigabytebereich.
2. **Schlüsselableitung** – [EMPFEHLUNG] scrypt, wie im age-Standard (2¹⁸): speicherhart wie Argon2id, standardkonform. PBKDF2 und Argon2id entfallen damit. [ANNAHME] Safari auf iPhone verkraftet die ≈ 256 MiB für scrypt → **muss S4b bestätigen**; sonst Arbeitsfaktor 2¹⁷ (128 MiB, weiterhin standardkonform lesbar).
3. **Zwei Schutzarten** (age erlaubt sie nicht in derselben Datei kombiniert):
   - **Passwort** – bei jedem Backup und jeder Wiederherstellung eingeben; FORGE speichert nichts.
   - **Schlüssel** – FORGE erzeugt einmal einen Schlüssel (`AGE-SECRET-KEY-1…`, 74 Zeichen) zum Ausdrucken bzw. Speichern im Passwortmanager und merkt sich **nur den öffentlichen Teil**. Backups lassen sich dann ohne Eingabe verschlüsseln (auch künftige automatische Backups); zum Wiederherstellen wird der Schlüssel eingefügt oder als Datei geladen.
4. **Vergessenes Passwort / verlorener Schlüssel** – [FEST] bedeutet Datenverlust; es gibt bewusst keine Hintertür. Gegenmittel: (a) beim Einschalten Bestätigung durch **erneute Eingabe** bzw. **Einfügen des gespeicherten Schlüssels** (Probe vor dem ersten verschlüsselten Backup), (b) Hinweis im Systemzustand, (c) unverschlüsselte Backups bleiben wählbar, (d) das Backup „vor Wiederherstellung“ wird mit derselben Einstellung geschützt.
5. **Lokale Verschlüsselung (F4)** – [EMPFEHLUNG] **nicht umsetzen**. Begründung:
   - Der einzige gefundene Weg (SQLite3 Multiple Ciphers als WASM) bedeutet, den SQLite-Kern (ADR-0011) gegen ein Paket ohne Lizenzangabe und mit unklarer Pflege zu tauschen, oder einen eigenen WASM-Build mit Emscripten dauerhaft zu pflegen.
   - Dateien im Blob-Store müssten zusätzlich verschlüsselt werden; Suchindex, Schnappschüsse und Backups-vor-Wiederherstellung ebenso.
   - Nutzen gering: iOS/iPadOS und macOS verschlüsseln Browserdaten bereits, solange das Gerät gesperrt ist; gegen Schadsoftware im entsperrten Konto hilft ein Schlüssel im Arbeitsspeicher kaum. Risiko hoch: Passwort vergessen = **alle** Daten weg, nicht nur ein Backup.
   - Paritätsliste Zeile 25 daher als **➖ bewusst anders gelöst** (Betriebssystem-Verschlüsselung + verschlüsselte Backups), sofern der Anwender zustimmt.

## 5. Offene Punkte

- **S4b (Anwender):** `release/spikes/s4-geraetetest.html` auf iPhone/iPad (und Mac Safari) öffnen, Test starten, Ergebnis kopieren und zurückmelden. Entscheidend: läuft „age mit Passwort“ durch oder bricht der Tab ab (Speicher)?
- Entscheidungen des Anwenders: Schutzarten (Passwort, Schlüssel, beides), F4 verzichten oder bauen, zusätzliche ≈ 145 KB in `forge.html`.
- [OFFEN] Ende-zu-Ende-Verschlüsselung für den späteren Sync (Stufe H) – kann dieselbe age-Grundlage (Schlüssel) nutzen.
