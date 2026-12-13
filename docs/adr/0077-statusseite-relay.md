# ADR-0077: Statusseite des Relays ohne Zugangsschlüssel

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (zwei Pfade im Relay; ohne sie bleibt alles wie bisher)
- **Erweitert:** ADR-0047 (REST-API über das lokale Relay)

## Kontext

Wer das Relay startet und seine Adresse oder `/api` im Browser öffnet, sieht nur `{"error":{"code":"relay.unauthorized",…}}`.
Das ist richtig (die Adressleiste schickt keinen Schlüssel), wirkt aber wie ein Fehler. Es fehlt eine einfache Antwort auf die
Fragen „läuft das Relay?“, „ist CUONG OS verbunden?“ und „stimmt mein Schlüssel?“.

## Entscheidung

1. [FEST] **`GET /`** liefert eine feste Statusseite (HTML, deutsch, hell/dunkel): Relay läuft, CUONG OS verbunden ja/nein mit
   Hinweis, Zahl der beantworteten Anfragen, Adresse, ein Feld zum Testen des Zugangsschlüssels und ein `curl`-Beispiel mit
   Platzhalter. Sie aktualisiert sich alle 3 Sekunden über `/_status`.
2. [FEST] **`GET /_status`** ohne Schlüssel: `{ relay, version, forge: "verbunden" | "getrennt", answered, uptimeSeconds }`.
   Weder Schlüssel noch Daten noch Tabellennamen; alle übrigen Pfade verlangen weiterhin den Schlüssel.
3. [FEST] **Sicherheit der Seite:** CSP `default-src 'none'`, das einzige Skript per SHA-256-Hash erlaubt, `connect-src 'self'`,
   keine externen Ressourcen, Ausgaben nur über `textContent`. Der Schlüsseltest ruft `/api` mit der Kopfzeile auf; der Schlüssel
   wird nicht gespeichert.
4. [EMPFEHLUNG] 401-Antworten enthalten `hint` mit der Kopfzeile `Authorization: Bearer <Schlüssel>` und dem Verweis auf `/`;
   das Terminal nennt beim Start die Adresse der Statusseite.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Schlüssel in der Adresse (`?token=`) erlauben | landet in Verlauf und Protokollen |
| Status nur im Terminal | der Browser ist der erste Ort, an dem Anwender nachsehen |
| Status in CUONG OS (vorhanden) | zeigt die Sicht von CUONG OS, nicht die des Relays; beide ergänzen sich |

## Folgen

- Positiv: Einrichtung und Fehlersuche ohne Terminal-Werkzeuge.
- Negativ: Jeder Prozess auf dem Rechner sieht, ob CUONG OS verbunden ist (keine Daten). Bei `--host 0.0.0.0` gilt das im Heimnetz.
