# ADR-0079: MCP-Endpunkt im Relay für lokale KI

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (ein Pfad im Relay, ein Schalter im Dienst; ohne sie bleibt die REST-API unverändert)
- **Erweitert:** ADR-0047 (REST-API über das lokale Relay), ADR-0060 (Agenten-API), ADR-0078 (KI-Entwurf)

## Kontext

Lokale KI-Programme wie LM Studio binden Werkzeuge über das Model Context Protocol (MCP) ein. Die REST-API mit OpenAPI
(ADR-0060) erreicht sie nur über Umwege. Ein eigener MCP-Server als zweiter Prozess würde Schlüssel, Freigaben und
Zugriffsweg verdoppeln. Das Relay hat schon alles, was nötig ist: Schlüssel, Auftragswarteschlange zur geöffneten
CUONG-OS-Seite und dort die Freigaben je Tabelle mit Journal.

## Entscheidung

1. [FEST] **`POST /mcp`** im Relay: MCP „Streamable HTTP“ mit JSON-RPC 2.0, Antworten als `application/json` (kein SSE,
   keine Sitzungen). Methoden `initialize` (Protokolle 2025-06-18, 2025-03-26, 2024-11-05), `ping`, `tools/list`,
   `tools/call`; Benachrichtigungen bekommen 202 ohne Inhalt, Stapel (Arrays) bis 50 Nachrichten. `GET` antwortet 405.
2. [FEST] **Gleicher Schutz wie die REST-API:** Kopfzeile `Authorization: Bearer <Schlüssel>`, nur freigegebene Tabellen.
   Zusätzlich wird ein `Origin`-Kopf abgelehnt, der nicht localhost ist (403, Schutz gegen DNS-Rebinding).
   Kennung im Journal: `X-Agent` oder `mcp`.
3. [FEST] **Werkzeuge** (deutsche Namen, Ergebnisse als JSON-Text): `tabellen_auflisten`, `tabelle_beschreiben`,
   `eintraege_suchen`, `eintraege_auflisten`, `eintrag_lesen`, `aenderung_vorschlagen`, `vorschlaege_status`,
   `app_entwurf_anleitung`, `app_entwurf_pruefen`. Fehler der Datenbrücke kommen als `isError: true` mit Code zurück,
   damit das Modell sie selbst beheben kann; unbekannte Werkzeuge sind JSON-RPC-Fehler −32602.
4. [FEST] **Schreiben nur als Vorschlag:** `aenderung_vorschlagen` setzt in der Datenbrücke `propose: true`. Der Dienst legt
   dann auch bei Freigabe „lesen und schreiben“ einen Vorschlag an (Begründung Pflicht); bei „nur lesen“ bleibt es bei der
   Ablehnung. Ausgeführt wird erst nach Freigabe unter „Integrationen“, mit Rückgängig.
5. [FEST] **App-Entwürfe** prüft die CUONG-OS-Seite im Kern (`aiDraftGuide`, `checkAiDraft` aus studio-core) ohne Daten zu
   berühren: Ergebnis `{ gueltig, app, inhalt, probleme, naechsterSchritt }`. Angelegt wird nur in CUONG OS über
   „Neue App mit KI“ (ADR-0078).
6. [EMPFEHLUNG] **stdio-Brücke** `node cuong-os-relay.mjs --mcp-stdio [--url …]` für Programme ohne HTTP-Unterstützung:
   je Zeile eine Nachricht an `/mcp`, Schlüssel aus `FORGE_RELAY_TOKEN`, Meldungen nur auf stderr; ist das Relay nicht
   erreichbar, antwortet sie mit −32000.
7. [EMPFEHLUNG] Statusseite und Terminal nennen die Adresse und ein `mcp.json`-Beispiel für LM Studio. [ANNAHME] Format
   `{"mcpServers":{"cuong-os":{"url":"…/mcp","headers":{"Authorization":"Bearer <Schlüssel>"}}}}`.
8. [FEST] Keine neue Abhängigkeit (kein MCP-SDK); das Relay bleibt eine Datei nur mit Node-Bordmitteln.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Eigener MCP-Server als Paket mit SDK | zweiter Prozess, zweiter Schlüssel, neue Abhängigkeit; Freigaben müssten doppelt gepflegt werden |
| MCP in der Browserseite | ein Browser kann keinen Server anbieten |
| Schreibwerkzeuge je nach Freigabe direkt ausführen | lokale Modelle irren sich häufig; Vorschläge mit Rückgängig sind die sichere Voreinstellung |
| SSE und Sitzungen | für Werkzeugaufrufe ohne Rückfragen nicht nötig; JSON-Antworten sind im Standard erlaubt |

## Folgen

- Positiv: LM Studio und andere MCP-Programme lesen eigene Daten und entwerfen Apps, die sie selbst prüfen und korrigieren.
- Positiv: Ein Weg für REST, Agenten und MCP – Freigaben, Journal und Vorschläge gelten überall gleich.
- Negativ: Funktioniert nur, solange CUONG OS geöffnet und mit dem Relay verbunden ist.
- [OFFEN] Ressourcen und Prompts aus MCP sowie direktes Anlegen eines geprüften Entwurfs als Vorschlag.
