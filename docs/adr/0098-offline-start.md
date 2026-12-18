# ADR-0098: Offline-Start mit Service Worker als Begleitdatei

- Status: Akzeptiert
- Datum: 2026-12-18
- Kennzeichnung: [EMPFEHLUNG]
- Ergänzt: ADR-0021 (Single-File-Build), ADR-0035 (CSP des HTML-App-Runners)

## Kontext

Die Daten von CUONG OS liegen im Browser (OPFS), die Seite selbst kommt aber bei jedem Start von ihrer Adresse. Auf dem iPhone ist das typischerweise ein Mac mini im Tailscale-Netz: Ohne Verbindung dorthin startet CUONG OS nicht, obwohl alle Daten auf dem Gerät liegen. Die Roadmap führt den „kalten Offline-Start auf dem iPhone“ als offen.

Browser halten eine Seite nur über einen Service Worker zuverlässig offline vor. Ein Service Worker muss als eigene Datei von derselben Herkunft geladen werden – `blob:`- und `data:`-Adressen sind dafür nicht erlaubt. In die einzelne HTML-Datei lässt er sich also nicht einbetten.

## Entscheidung

1. [FEST] Der Build bleibt **eine** Datei `cuong-os.html` (ADR-0021 unverändert). Der Offline-Start ist eine **optionale Begleitdatei** `cuong-os-sw.js` im Release, wie `cuong-os-relay.mjs`. Quelle: `tools/forge-offline/cuong-os-sw.js`, die Kopie in `release/` ist byte-gleich (Test) und steht in `SHA256SUMS` (`tools/check-docs.mjs`).
2. [FEST] Die Seite meldet beim Start `cuong-os-sw.js` aus ihrem eigenen Ordner an (`scope: './'`, `updateViaCache: 'none'`) – nur in einem sicheren Kontext (https:// oder localhost), nie per `file://`, nie im Runner. Fehlt die Datei, scheitert nur die Anmeldung; alles läuft wie bisher.
3. [FEST] Der Worker behandelt **nur GET-Anfragen auf HTML-Seiten derselben Herkunft innerhalb seines Ordners**. Alle anderen Anfragen (Sync-Server, Relay, Netz-Freigaben, lokale KI) reicht er nicht an sich und verändert sie nicht.
4. [FEST] **Netz zuerst**: Mit Verbindung kommt die aktuelle Datei und ersetzt die Kopie – Updates funktionieren wie bisher durch Ersetzen der Datei. Ohne Netz, bei Fehlerantworten oder nach 4 Sekunden ohne Antwort liefert er die zuletzt gespeicherte Kopie; die Netzantwort aktualisiert die Kopie dann im Hintergrund. Gespeichert werden nur vollständige eigene HTML-Antworten (Status 200, keine Weiterleitung). Beim Installieren speichert er die Seite, die ihn angemeldet hat; alte Kopien früherer Worker-Versionen entfernt er.
5. [FEST] **CSP**: Die strikte Richtlinie bleibt `worker-src blob:`. Das Boot-Skript ergänzt zur Laufzeit genau eine Quelle – die absolute Adresse von `cuong-os-sw.js` im eigenen Ordner –, nur außerhalb des Runners, nur unter https:// oder http://localhost und nur, wenn die Adresse eine einzelne CSP-Quelle bleibt (keine Leerzeichen, `;`, `,`, Anführungszeichen). Die Runner-CSP behält `worker-src 'none'`. `tools/check-singlefile.mjs` prüft das.
6. [FEST] Der **Systemzustand** zeigt „Offline-Start“: bereit (Kopie vorhanden), wird angelegt, Datei fehlt (Warnung) oder keine https-Adresse (Info).

## Folgen

- [EMPFEHLUNG] Auf dem iPhone `cuong-os.html` und `cuong-os-sw.js` gemeinsam ausliefern (z. B. `tailscale serve` auf dem Mac mini) und einmal mit Netz über das Home-Bildschirm-Symbol öffnen.
- [ANNAHME] Safari auf iOS behandelt Service Worker von Home-Bildschirm-Web-Apps wie Chromium (seit iOS 11.3 unterstützt); der Gerätetest (`docs/geraetetest-0.1.md`, Punkt 19) bestätigt das auf dem Gerät. Playwright prüft nur Chromium.
- [ANNAHME] 4 Sekunden Wartezeit sind ein Kompromiss: kurz genug für einen Start ohne Verbindung, lang genug, dass im langsamen Netz meist die aktuelle Datei kommt.
- [OFFEN] Ein Hinweis „neue Version verfügbar“ ohne Neuladen ist nicht Teil dieses Schritts – mit Netz ist ohnehin jeder Start aktuell.
- Die Daten werden vom Worker nie berührt; Backups und Sync bleiben unverändert.
