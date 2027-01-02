# 07 – Sicherheitskonzept

## 1. Schutzziele und Annahmen

| Schutzziel | Priorität | Begründung |
|---|---|---|
| Integrität und Verfügbarkeit der eigenen Daten | höchste | Datenverlust ist der größte reale Schaden |
| Vertraulichkeit (Finanzen, Verträge, Personen) | hoch | sensible Daten (Immobilien, Mieter) |
| Unversehrtheit der Anwendung (kein fremder Code) | hoch | KI-generierte und importierte Definitionen |

**Annahmen [ANNAHME]:** Ein Anwender, wenige Geräte, die ihm gehören. Mehrbenutzerbetrieb ist kein Ziel bis 1.0; das Rechtemodell (Studio/Runtime) ist jedoch so angelegt, dass es erweitert werden kann. Mehrere Personen sind für 1.2 geplant (ADR-0114); vor deren Code werden diese Annahmen und die Bedrohungen erweitert. Mieterdaten sind personenbezogene Daten Dritter: Löschung und Export müssen möglich sein (DSGVO-Pflichten treffen den Anwender als Vermieter).

## 2. Bedrohungen und Gegenmaßnahmen

| # | Bedrohung | Gegenmaßnahme | Ab |
|---|---|---|---|
| T1 | **Script-Injection über Nutzerdaten** (Feldwerte, Labels, importierte Definitionen) | Kein `innerHTML` mit Daten; Rendering nur über das Framework mit Escaping; Markdown mit eigenem Renderer ohne HTML-Durchreichung; strikte **Content Security Policy** (seit [ADR-0035](../adr/0035-html-apps-isolierter-runner.md) vom Boot-Skript als erstes Element gesetzt) mit beim Build berechneten Hashes der eingebetteten Skripte und Styles (`default-src 'none'; script-src 'sha256-…' 'wasm-unsafe-eval'; worker-src blob:; …`, siehe [ADR-0021](../adr/0021-single-file-build.md)); kein `'unsafe-inline'`, kein `'unsafe-eval'`; Links nur `http(s)`/`mailto`/`tel` | 0.1 |
| T2 | **Code-Ausführung über Formeln** | Eigener Parser und Interpreter, kein `eval`, kein `new Function`, kein Zugriff auf JS-Objekte; Funktionsliste als Whitelist; Schritt- und Rekursionslimit; reine Funktionen (keine Netzwerk- oder Dateizugriffe) | 0.5 |
| T3 | **SQL-Injection** | UI und Definitionen enthalten kein SQL; Bezeichner nur aus validierten IDs; alle Werte gebunden; Tests mit bösartigen Labels und Keys | 0.1 |
| T4 | **Schädliche oder fehlerhafte Definitionen** (Import, Vorlage, KI) | 3-stufige Validierung; Publish nur mit Migrationsplan; destruktive Schritte nur mit Bestätigung; Größenlimits (z. B. ≤ 500 Tabellen, ≤ 500 Felder pro Tabelle, ≤ 5 MB JSON) | 0.1 |
| T5 | **ReDoS** über Validierungsmuster | Musterlänge begrenzt; Prüfung im Worker mit Zeitlimit; langfristig RE2-kompatible Teilmenge | 0.1 |
| T6 | **CSV-Formel-Injection** beim Export (Excel führt `=…` aus) | Werte, die mit `=`, `+`, `-`, `@`, Tab oder CR beginnen, beim CSV-Export mit `'` maskieren (Option, standardmäßig an) | 0.1 |
| T7 | **Verlust oder Diebstahl eines Geräts** | Gerätesperre und Verschlüsselung des Betriebssystems vorausgesetzt; optional App-Sperre (Passkey/PIN) ab 0.7; Backups verschlüsselt | 0.2 |
| T8 | **Kompromittierter Sync-Server** | Server sieht nur verschlüsselte Payloads (E2E, **[OFFEN]**); TLS; Authentifizierung pro Gerät mit widerrufbaren Schlüsseln | 0.7 |
| T9 | **Lieferkette** (npm-Pakete) | wenige Abhängigkeiten; Lockfile; gepinnte Versionen; `npm audit`/OSV in CI; keine Laufzeit-CDNs; WASM-Dateien mit Prüfsumme im Repo dokumentiert; reproduzierbarer Build, Prüfsumme `forge.html.sha256` zu jedem Release | 0.1 |
| T10 | **Geheimnisse im Code** | keine Zugangsdaten oder API-Schlüssel im Repo **[FEST]**; Secret-Scanning in CI; KI-Schlüssel nur lokal und vom Anwender eingegeben | 0.1 |
| T11 | **Externe API-Aufrufe aus Automationen** | erlaubte Ziele explizit pro Automation; Bestätigung bei erster Nutzung; Protokoll jedes Aufrufs; Geheimnisse in eigenem, verschlüsseltem Speicher, nie in der Definition | 0.8 |
| T12 | **Datenabfluss an KI-Anbieter** | KI ist optional; vor dem Senden wird angezeigt, *was* gesendet wird (standardmäßig nur die Definition, keine Fachdaten); lokale Modelle möglich | 1.0 |
| T14 | **Node-RED als Angriffsfläche** (Editor mit Codeausführung, Zugangsdaten externer Dienste, API-Token mit Schreibrechten) | Node-RED-Editor nie öffentlich erreichbar (nur lokales Netz/VPN), `adminAuth` aktiv, `credentialSecret` gesetzt; FORGE-Token mit minimalen Rechten pro App/Tabelle, widerrufbar, Rate-Limit; alle Schreibzugriffe nur über Commands, im Journal mit `actor = integration:node-red`; kein Dateizugriff auf die Datenbank ([ADR-0020](../adr/0020-node-red-integration.md)) | 0.7/0.8 |
| T13 | **Fehlerhafte Wiederherstellung überschreibt gute Daten** | Restore immer in neuen Workspace oder nach automatischem Snapshot; Prüfsummen und `integrity_check` vor Umschalten | 0.2 |
| T15 | **Fremder Code in eingelesenen HTML-Apps** (Skripte des Anwenders oder Dritter) | Ausführung nur im Runner: Iframe-Sandbox **ohne** `allow-same-origin` (opake Herkunft, kein Zugriff auf FORGE-Seite/OPFS/IndexedDB), eigene CSP ohne Netzwerk, Frames, Worker; Runner-Modus nur bei opaker Herkunft (Schutz gegen Einbettung durch fremde Seiten); Nachrichten nur zwischen Runner und eigener Seite; Datenzugriff erst mit K2 und nur nach Freigabe ([ADR-0035](../adr/0035-html-apps-isolierter-runner.md)) | K1 |
| T16 | **Zugriff auf Apple Kalender, Erinnerungen und Kontakte** über das Hilfsprogramm (ADR-0106, ADR-0108): fremde Webseite oder Gerät liest oder ändert Termine und Kontakte, versehentliche Massenlöschung, ungewollte Einladungen | Nur `127.0.0.1`, Zugangsschlüssel (Datei nur für den Besitzer lesbar), jede Änderung geprüft, Daten nie im Programmtext; fehlende oder teilweise Erlaubnis ist ein Fehler statt einer leeren Liste; mehr als zehn Löschungen nur mit Bestätigung; Termine mit Teilnehmern und Serien nur lesen | 0.7 |
| T17 | **Zugriff auf den Anwendungsserver** (ADR-0113): fremdes Gerät oder fremde Webseite liest oder ändert Daten, Passwort wird erraten, Mitlesen im Netz | Standard nur `127.0.0.1`, https davor (`tailscale serve`); Einrichtung nur mit Code aus dem Serverprotokoll; scrypt, Sperre nach fünf Fehlversuchen; Cookie `HttpOnly`/`SameSite=Strict`, Prüfung von `Origin`; nur Methoden des Dienstes aufrufbar; Datenordner nur für den Besitzer lesbar. Der Server sieht alle Daten im Klartext – der Rechner selbst muss geschützt sein. Cookies gelten je Rechnername, nicht je Port: Unter demselben Namen nur vertrauenswürdige Dienste betreiben | 0.7 |
| T18 | **Mitteilungen bei geschlossenem CUONG OS** (ADR-0115): Fremde lesen Titel auf dem Sperrbildschirm oder unterwegs mit, ein verlorenes oder abgemeldetes Gerät bekommt weiter Mitteilungen, eine angemeldete Seite lässt den Server beliebige Adressen aufrufen | Text bis zum Gerät verschlüsselt (RFC 8291), der Push-Dienst sieht nur Zeitpunkt, Größe und Empfangsadresse; „Ohne Inhalt“ schickt keine Titel; Abmelden, Entfernen und Passwortänderung beenden die Zustellung; nur https-Adressen von Apple, Google, Mozilla und Microsoft; das Ziel einer Mitteilung enthält nur Kennungen und wird geprüft; Schlüssel und Empfangsadressen liegen in einer nur für den Besitzer lesbaren Datei und nie in Backups | 0.8 |

## 3. Verschlüsselung

| Einsatz | Verfahren | Status |
|---|---|---|
| Transport | HTTPS (TLS 1.3), HSTS | [FEST] |
| Backups | **AES-256-GCM** über WebCrypto; Schlüssel aus Passphrase mit **PBKDF2-HMAC-SHA-256 (≥ 600 000 Iterationen)** oder Argon2id (WASM) – Wahl in Spike S4; Containerformat offen dokumentiert, Entschlüsselung mit einem kleinen Referenzskript (Python/Node) ohne FORGE möglich | [EMPFEHLUNG] |
| Alternative für Backups | Format **age** (offener Standard, viele Implementierungen) – bevorzugt, wenn eine ausgereifte JS-Implementierung verfügbar ist | [OFFEN] Spike S4 |
| Lokale Datenbank | keine zusätzliche Verschlüsselung in 0.1 (Gerätverschlüsselung des Betriebssystems); SQLCipher-artige Verschlüsselung erst bei Bedarf | [EMPFEHLUNG] |
| Sync-Payloads | E2E mit Workspace-Schlüssel, Schlüsselverteilung per QR-Code zwischen eigenen Geräten | [OFFEN] |

**Wichtig:** Eine vergessene Backup-Passphrase bedeutet Datenverlust. Deshalb: Passphrase-Hinweis, Möglichkeit eines zusätzlichen **Wiederherstellungsschlüssels** zum Ausdrucken, und unverschlüsselte Backups bleiben bewusst wählbar (z. B. für einen lokalen Tresor).

## 4. Authentifizierung (ab 0.7)

- Lokal ohne Server: keine Anmeldung nötig; optionale App-Sperre.
- Mit Server: Geräte-Kopplung über einmaligen Code; danach pro Gerät ein Schlüsselpaar oder Passkey (WebAuthn). Keine Passwörter auf dem Server, wenn vermeidbar.
- Server-seitig: Rate-Limiting, Protokoll von Anmeldungen, Widerruf einzelner Geräte.

## 5. Sicherheitsregeln für die Entwicklung

1. Keine Verwendung von `eval`, `new Function`, `innerHTML`, `document.write` (ESLint-Regeln, CI bricht ab).
2. Jede neue Abhängigkeit braucht eine Begründung im PR (Lizenz, Größe, Wartung).
3. Jeder Parser für Fremddaten (Import, Definition, Backup, Formel) bekommt einen Fuzz- oder Property-Test.
4. Sicherheitsrelevante Änderungen werden im ADR oder im PR ausdrücklich gekennzeichnet.
