# ADR-0113: Anwendungsserver mit zentraler SQLite-Datenbank

- **Status:** Akzeptiert (ergänzt 0011, 0021 und 0082; Ausnahme von 0099)
- **Kategorie:** [FEST]
- **Datum:** 2027-01-01
- **Umkehrkosten:** gering (die Browser-Fassung bleibt vollständig; Daten wechseln per Backup in beide Richtungen)

## Kontext

Der Anwender möchte CUONG OS auch mit einem Anwendungsserver und einer zentralen Datenbank betreiben und hat sich für SQLite entschieden.
Bisher liegt die Datenbank im Browser jedes Geräts; mehrere Geräte gleicht der Sync-Server (ADR-0082) ab. Die Oberfläche spricht schon
immer nur über ein serialisierbares Protokoll mit dem Kern (Dokument 05), der Kern ist frei von Browser-APIs.

## Entscheidung

1. [FEST] **Ein Kern, zwei Betriebsarten.** `createForgeCore` (`@forge/rpc`) verdrahtet den Kern für beide: im Worker des Browsers mit SQLite-WASM und OPFS, auf dem Server mit `node:sqlite` und Dateien (`@forge/adapter-node`). Fachlogik, Migrationen, Journal und Rechte sind derselbe Code. Die Einzeldatei bleibt ohne Server nutzbar.
2. [FEST] **Ein Prozess, eine Datei.** `cuong-os-server.mjs` (`apps/forge-server`) ist eine gebaute Datei ohne weitere Pakete und braucht Node ab 22.13. Er öffnet die Datenbank exklusiv; ein zweiter Server auf demselben Ordner startet nicht. Journalmodus `TRUNCATE`, damit dieselbe Datei auch im Browser lesbar bleibt.
3. [FEST] **Seite und Schnittstelle von derselben Adresse.** Der Server liefert `cuong-os.html` mit einem Kennzeichen aus. Nur dann erlaubt das Startskript zusätzlich Verbindungen zur eigenen Adresse; HTML-Apps bleiben ohne Netz. Aufrufe gehen per `POST /_cuong/rpc`; nur Methoden des Dienstes sind erreichbar, Anfragen fremder Seiten werden abgelehnt.
4. [FEST] **Anmeldung.** Einmalige Einrichtung mit einem Code aus dem Serverprotokoll, danach ein Passwort für alle Geräte. Gespeichert werden nur ein scrypt-Wert und Prüfsummen der Sitzungen. Cookie `HttpOnly` und `SameSite=Strict`, über https zusätzlich `Secure`. Nach fünf Fehlversuchen wird der Absender zeitweise gesperrt; eine Passwortänderung meldet andere Geräte ab.
5. [FEST] **Standard ist `127.0.0.1`.** In andere Geräte kommt der Server über einen https-Zugang davor, empfohlen `tailscale serve`. Ein Betrieb im offenen Internet ist nicht vorgesehen.
6. [FEST] **Gleichzeitige Arbeit.** Die vorhandene Versionsprüfung je Eintrag lehnt veraltete Änderungen ab. Änderungen an Einstellungen laufen nacheinander. Ein Datenbankwechsel gilt für alle Geräte; Seiten mit der vorherigen Datenbank werden abgewiesen und müssen neu laden.
7. [FEST] **Kein stilles Wiederholen.** Bricht die Verbindung ab, meldet die Oberfläche das und gibt das Formular wieder frei. Bei abgelaufener Anmeldung erscheint ein Dialog; danach läuft derselbe Aufruf weiter.
8. [EMPFEHLUNG] **Tägliches Backup** im Datenordner, nur bei Änderungen, die letzten sieben je Datenbank. Es ersetzt kein Backup an einem anderen Ort und zählt deshalb nicht als „Letztes Backup“.

## Verhältnis zu anderen Entscheidungen

- **ADR-0099 (Versionsplan):** Bis 1.0 sind nur Arbeiten an der Verlässlichkeit vorgesehen. Der Server ist eine bewusste Ausnahme auf ausdrücklichen Wunsch des Anwenders; die Freigabekriterien für 1.0 ändern sich nicht.
- **ADR-0082/0100 (Synchronisation, Verschlüsselung):** Der Sync-Server bleibt für Geräte, die offline arbeiten, und ohne Fachlogik. Der Anwendungsserver muss die Daten lesen können; Ende-zu-Ende-Verschlüsselung ist mit ihm nicht möglich.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| PostgreSQL | zweiter SQL-Dialekt für Abfragen, Migrationen und Suche; eigener Datenbankdienst; kein Austausch der Datei mit dem Browser |
| Sync-Server zur Zentrale ausbauen | keine echte zentrale Datenbank, Fachlogik weiter nur in den Geräten |
| Mehrere Serverprozesse | SQLite hat einen Schreiber; für wenige Personen unnötig |

## Grenzen und nächste Stufen

- Änderungen anderer Geräte erscheinen beim Neuladen oder Seitenwechsel, nicht sofort.
- Es gibt ein Konto: Im Verlauf steht nicht, welche Person etwas geändert hat; Einstellungen gelten für alle.
- Zeitgesteuerte Automationen laufen auf dem Server durchgehend. Sync, Apple-Abgleich und Relay brauchen weiter eine geöffnete Seite.
- Ohne Verbindung zum Server ist keine Arbeit möglich.
- [ANNAHME] Der Betrieb auf einem Mac mini mit iPhone und iPad funktioniert wie im Test (Linux, Chromium). Auf echten Geräten ist er noch nicht geprüft.
- [OFFEN] **Stufe 2:** mehrere Personen mit Rechten, persönlichen Einstellungen und sofort sichtbaren Änderungen. **Stufe 3:** Offline-Arbeit über den vorhandenen Abgleich. Beides braucht ein eigenes ADR.
