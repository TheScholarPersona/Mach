# ADR-0047: Eigene REST-API über ein lokales Relay

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** gering (Relay ist ein eigenständiges Werkzeug; ausgeschaltet geht keine Anfrage hinaus)

## Kontext

Der Anwender wünscht REST-Integration in beide Richtungen (2026-12-02). Für „FORGE bietet eine REST-API an“ gilt: Eine Webseite kann keinen Server öffnen, und die Daten liegen im
Browser (OPFS) – ein Server-Prozess kommt nicht an sie heran. Ein vollwertiger Server mit eigener Datenhaltung und Geräteabgleich ist Stufe H (ADR-0013).

## Entscheidung

1. [EMPFEHLUNG] **Lokales Relay als Vermittler:** `tools/forge-relay/relay.mjs` (Node ≥ 18, keine Abhängigkeiten, wird als `forge-relay.mjs` neben `forge.html` ausgeliefert). Es nimmt REST-Aufrufe an
   (`/api/<tabelle>[/<id>]`, GET/POST/PATCH/DELETE), stellt sie als Aufträge bereit und gibt die Antwort zurück. Es speichert keine Daten und führt nichts selbst aus.
2. [EMPFEHLUNG] **FORGE holt Aufträge ab** (lange Abfrage `/_forge/next`, Gruß `/_forge/hello`, Antwort `/_forge/result`), solange die Seite geöffnet und die REST-API eingeschaltet ist.
   Kein eingehender Port im Browser nötig; das Relay muss unter den Netz-Freigaben stehen (ADR-0046, ab Werk localhost). Ist FORGE nicht verbunden, antwortet das Relay mit 503.
3. [FEST] **Ausführung wie die Datenbrücke** (ADR-0042, gemeinsame Funktion im Dienst): Freigaben je Tabelle (lesen / lesen und schreiben, eigene Liste für die REST-API), Prüfung jeder Eingabe,
   normale Commands mit Journal und Rückgängig, Rolle `user`, Akteur `api:relay`. Werte nach Feldschlüssel, Beträge als exakter Text.
4. [FEST] **Zugangsschlüssel:** Das Relay erzeugt beim Start einen zufälligen Schlüssel (oder nimmt `FORGE_RELAY_TOKEN`), vergleicht in konstanter Zeit und verlangt ihn von beiden Seiten
   (`Authorization: Bearer …`). Standard: nur `127.0.0.1`. Der Schlüssel liegt in den Einstellungen des Arbeitsbereichs (und damit in Backups).
5. [EMPFEHLUNG] **HTTP-Status aus Fehlercodes:** 401 Schlüssel, 403 keine Freigabe, 400/422 ungültige Werte, 409 Konflikt/Eindeutigkeit, 404 nicht gefunden, 503 FORGE nicht verbunden, 504 Zeitüberschreitung.

## Folgen

- Node-RED und Skripte erreichen FORGE-Daten, solange FORGE geöffnet ist – ausreichend für den Einzelplatz; Dauerbetrieb ohne geöffnete Seite bleibt Stufe H.
- [OFFEN] Ereignisse an das Relay weiterreichen (Webhooks, z. B. für Node-RED-Flows) und Mehrbenutzerzugriff.
- [ANNAHME] Wer das Relay mit `--host 0.0.0.0` im Heimnetz öffnet, schützt es allein mit dem Schlüssel (ohne TLS); empfohlen bleibt `127.0.0.1`.
