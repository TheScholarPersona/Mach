# ADR-0020: Integration von Node-RED als externe Integrations- und Automationsplattform

- **Status:** Vorgeschlagen
- **Kategorie:** [FEST] (Integration von Node-RED zu einem späteren Zeitpunkt, Anwenderwunsch 2026-11-28) / [EMPFEHLUNG] (Art der Integration) / [OFFEN] (Zeitpunkt, Umfang)
- **Datum:** 2026-11-28
- **Entscheiden bis:** Umfang vor Beginn von 0.8 (Automation Engine); vorbereitende Punkte ab 0.1
- **Umkehrkosten:** gering, wenn die Vorbereitungen aus §4 umgesetzt sind

## Kontext

Der Anwender möchte Node-RED später integrieren. Node-RED (OpenJS Foundation, Apache-2.0 **[ANNAHME, vor Nutzung prüfen]**) ist eine flussbasierte, visuelle Automationsplattform auf Node.js mit einem großen Ökosystem an Knoten (HTTP, MQTT, E-Mail, Zeitpläne, Smart Home, Datenbanken, APIs).

Relevante Anforderungen:

- Handover §5.7: Zeitgesteuerte Automationen bei geschlossener Anwendung brauchen „gegebenenfalls einen separaten Hintergrunddienst". Node-RED kann genau dieser Dienst sein.
- Aktion „Externe API aufrufen" (§5.7) und Anbindung externer Systeme.
- Kernfunktionen dürfen nicht von externen Diensten abhängen; Offline-Nutzung auf iPhone/iPad (§2, §8).
- Datenintegrität vor allem anderen; Änderungen nachvollziehbar (§7, §14).

Wichtige Eigenschaften von Node-RED:

- Läuft als **Serverprozess** (Node.js, typischerweise Docker, Heimserver, Raspberry Pi). Es läuft **nicht** im Browser und nicht auf iPhone/iPad.
- Flows können über `function`-Knoten **beliebigen JavaScript-Code** ausführen.
- Flows liegen in einer eigenen Datei (`flows.json`), Zugangsdaten in einer eigenen, verschlüsselbaren Datei (`flows_cred.json`).

## Entscheidung

### 1. Rolle von Node-RED

Node-RED wird als **optionale, externe Integrations- und Hintergrundplattform** angebunden, **nicht** als Ersatz für die eingebaute Automation Engine und **nicht** als Bestandteil des Kerns.

| Aufgabe | Zuständig |
|---|---|
| Einfache Automationen innerhalb von FORGE (Trigger → Bedingung → Aktion, z. B. „Status geändert → Aufgabe erzeugen") | eingebaute **FORGE Automation Engine** (0.8), läuft lokal und offline, Teil der App-Definition, validiert, im Backup enthalten |
| Zeitgesteuerte Abläufe bei geschlossener App, Integration externer Systeme (E-Mail, Banking-Exporte, Smart Home, MQTT, Webhooks, Drittanbieter-APIs), komplexe Abläufe mit eigener Logik | **Node-RED** |

Grund: Eine FORGE-App muss ohne Server vollständig funktionieren, auch offline auf dem iPhone. Node-RED-Flows liegen außerhalb der App-Definition. Sie sind daher nicht durch FORGE validierbar, nicht Teil des App-Exports und können beliebigen Code ausführen. Sie eignen sich als Erweiterung, nicht als Fundament.

### 2. Technische Anbindung

```mermaid
flowchart LR
  subgraph Geräte
    D1["iPhone / iPad / MacBook<br/>FORGE PWA (lokal SQLite)"]
  end
  subgraph Server["Eigener Server (Docker)"]
    FS["FORGE Server<br/>Sync-Relay + Replikat + Integrations-API"]
    NR["Node-RED<br/>+ node-red-contrib-forge"]
  end
  EXT["Externe Systeme<br/>E-Mail · MQTT · APIs · Smart Home"]

  D1 <-- "Sync (Operationen)" --> FS
  FS -- "Ereignisse (WebSocket / Webhook)<br/>mit Cursor, at-least-once" --> NR
  NR -- "Commands über HTTPS-API<br/>Token mit Rechten, idempotent" --> FS
  NR <--> EXT
```

1. **Ereignisse FORGE → Node-RED:** Der FORGE-Server stellt die Domain-Events (`record.created`, `record.updated`, …, `definition.published`) als **Ereignisstrom** bereit: WebSocket oder ausgehende Webhooks. Grundlage ist das Änderungsjournal. Jedes Ereignis trägt einen **Cursor** (Journal-Position bzw. HLC), sodass Node-RED nach Unterbrechungen genau dort weiterlesen kann. Zustellung erfolgt mindestens einmal (*at-least-once*); Empfänger müssen Duplikate über `op_id` erkennen.
2. **Commands Node-RED → FORGE:** Node-RED schreibt **ausschließlich über die öffentliche Command-API** (`record.create`, `record.update`, …), mit `clientOpId` für Idempotenz. Diese Schreibzugriffe durchlaufen dieselbe Validierung, dieselben Transaktionen und dasselbe Journal wie Änderungen aus der Oberfläche und werden wie diese auf alle Geräte synchronisiert.
3. **Abfragen:** über die Query-API mit Query-AST (ADR-0019), nie mit SQL.
4. **Eigenes Knotenpaket `node-red-contrib-forge`** (Apache-2.0 oder MIT) mit den Knoten:
   - `forge-config` (Verbindung, Token),
   - `forge-trigger` (Ereignisse nach App/Tabelle/Feld filtern),
   - `forge-query` (Datensätze abfragen),
   - `forge-create`, `forge-update`, `forge-delete` (Commands),
   - `forge-notify` (Benachrichtigung an die FORGE-Oberfläche).
   Das Paket nutzt nur die öffentliche API und enthält keine FORGE-Interna.
5. **Optional, erst später:** Eine Automationsaktion `external.webhook` in der FORGE Automation Engine kann einen Node-RED-Flow gezielt aufrufen (z. B. „Rechnung als PDF erzeugen und versenden").

### 3. Ausdrücklich ausgeschlossen

| Ausgeschlossen | Grund |
|---|---|
| Node-RED greift **direkt auf die SQLite-Datei** zu (Schreiben) | umgeht Validierung, Journal, Sync und Migrationen; führt zu Datenverlust und inkonsistenten Geräten |
| Direkter **Lesezugriff** auf die aktive Datei | Sperrkonflikte, Abhängigkeit von internen Tabellennamen. Zulässig ist nur Lesen eines **Snapshots** bzw. der lesbaren Views für Auswertungen |
| Node-RED als einzige Automation Engine | keine Offline-Nutzung, kein Teil der App-Definition, nicht validierbar, beliebiger Code |
| Einbetten des Node-RED-Editors in FORGE Studio (iframe) | eigene Authentifizierung und Sicherheitsgrenze, hoher Aufwand, wenig Nutzen. Ein Link aus Studio zum Node-RED-Editor genügt |

### 4. Was schon jetzt vorbereitet wird (ab 0.1)

Diese Punkte kosten heute wenig und vermeiden später einen Umbau:

1. **Akteur im Journal:** `_forge_journal` erhält die Spalte `actor` (z. B. `user:local`, `device:dev_…`, `integration:node-red`, `automation:aut_…`). So bleibt nachvollziehbar, wer eine Änderung ausgelöst hat ([03](../architecture/03-datenmodell-und-sqlite.md)).
2. **Herkunft in Domain-Events:** Jedes Event trägt `actor` und `origin` ([05](../architecture/05-module-und-schnittstellen.md) §3.5). Damit kann Node-RED seine eigenen Änderungen erkennen und **Endlosschleifen** vermeiden (Flow ändert Datensatz → Ereignis → Flow ändert Datensatz …).
3. **Versionierter Ereignisvertrag:** Events haben ein Feld `eventVersion`. Vor 0.7 wird ein JSON-Schema für Events veröffentlicht (`schema/forge-domain-event.v1.schema.json`).
4. **Das Journal ist gleichzeitig der Ausgangskorb (*Outbox*)** für externe Empfänger, mit fortlaufender Position als Cursor. Es wird kein zweiter Mechanismus gebaut.
5. **Der Akteur wird vom `app-service` aus der authentifizierten Verbindung gesetzt**, nie vom Aufrufer selbst angegeben.

## Konsequenzen

**Positiv**

- Hintergrundausführung, Zeitpläne und Hunderte fertiger Integrationen, ohne sie in FORGE selbst zu bauen.
- Kein Einfluss auf Kern, Offline-Fähigkeit oder Datenmodell; Node-RED bleibt austauschbar (z. B. gegen n8n oder eigene Skripte), weil nur die öffentliche API genutzt wird.

**Negativ / Folgearbeiten**

- Setzt einen **FORGE-Server** voraus (Sync-Relay mit Replikat des Workspace oder zentralen Server-Modus). Realistisch ist die Integration daher **frühestens mit 0.7**, sinnvoll **parallel zu 0.8**.
- Ist der Sync Ende-zu-Ende-verschlüsselt (ADR-0013, offen), kann der Server die Daten nicht lesen. Dann braucht Node-RED einen eigenen Workspace-Schlüssel und arbeitet faktisch wie ein weiteres Gerät. Das ist eine bewusste Abwägung zwischen Vertraulichkeit und Integration und wird bei der Sync-Entscheidung mitentschieden.
- Node-RED-Flows und deren Zugangsdaten sind **nicht** automatisch im FORGE-Backup. Empfehlung: `flows.json` in Git versionieren, `credentialSecret` setzen, optional das Node-RED-Verzeichnis als Zusatz in das Server-Backup aufnehmen.
- Sicherheit: siehe [07](../architecture/07-sicherheit.md), Bedrohung T14.

## Überprüfung

- Vor 0.8: Abgleich, welche Automationen eingebaut und welche über Node-RED laufen sollen.
- Wenn Node-RED sich als Hauptweg für Automationen herausstellt, prüfen, ob die eingebaute Automation Engine schlanker ausfallen kann.
