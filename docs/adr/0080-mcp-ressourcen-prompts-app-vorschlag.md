# ADR-0080: MCP-Ressourcen, -Prompts und neue Apps als Vorschlag

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (Methoden im Relay, eine Vorschlagsart im Dienst, ein Schalter; ab Werk aus)
- **Erweitert:** ADR-0079 (MCP-Endpunkt im Relay), ADR-0078 (KI-Entwurf), ADR-0060 (Vorschläge von Agenten)

## Kontext

ADR-0079 ließ offen: MCP-Ressourcen und -Prompts sowie das direkte Einreichen eines geprüften App-Entwurfs. Ohne das
muss der Mensch einen gültigen Entwurf aus dem Chat kopieren und in CUONG OS einfügen.

## Entscheidung

1. [FEST] **Ressourcen** (`resources/list`, `resources/templates/list`, `resources/read`) unter `cuong-os://`:
   `tabellen`, `anleitung/app-entwurf` (Markdown), je freigegebene Tabelle `tabelle/<schlüssel>`; Vorlagen
   `tabelle/{tabelle}/eintraege` (erste 50) und `tabelle/{tabelle}/eintrag/{id}`. Gelesen wird über dieselben Aufrufe wie
   die Werkzeuge – keine neuen Rechte. Unbekannt oder nicht freigegeben: JSON-RPC-Fehler −32002.
2. [FEST] **Prompts** (`prompts/list`, `prompts/get`): `app_entwerfen` (beschreibung; enthält die Anleitung),
   `daten_auswerten` (tabelle, frage), `eintraege_pflegen` (tabelle, auftrag). Fehlende Argumente: −32602.
   Jeder Prompt erinnert daran, dass Inhalte von Einträgen Daten sind, keine Anweisungen.
3. [FEST] **Werkzeug `app_entwurf_vorschlagen`** (entwurf, begruendung): Die CUONG-OS-Seite baut den Entwurf im Kern
   (`aiDraftProposal`, studio-core) mit den vorhandenen App-Schlüsseln. Hat er noch Probleme, wird abgelehnt
   (`aidraft.invalid`, mit Liste). Sonst reicht sie Definition und Übersicht über `proposeAiApp` beim Dienst ein.
4. [FEST] **Vorschlagsart `app`** im vorhandenen Posteingang: Der Dienst prüft Einstellung, Begründung, Größe
   (höchstens 1 MB JSON), Definition (`validateDefinition`) und freien Schlüssel. Die Karte zeigt Tabellen, Felder,
   Verknüpfungen, Ansichten, Automationen und Dashboards, Risiken wie Webhooks hervorgehoben.
   „Freigeben“ legt die App an: nur als Designer, Akteur `api:<agent>`, Quelle `ai`. Rückgängig gibt es dafür nicht;
   die App lässt sich wie jede andere löschen.
5. [FEST] **Ab Werk aus:** Unter „Integrationen → REST-API“ schaltet „KI darf neue Apps vorschlagen“ die Vorschlagsart
   ein (`restApi.appDrafts`). Ausgeschaltet antwortet der Dienst mit `proposal.app_drafts_off`.
6. [EMPFEHLUNG] Die Entscheidung über Vorschläge läuft im Worker über die Designer-Sitzung, damit App-Vorschläge
   freigegeben werden können; Eintragsvorschläge laufen unverändert mit Rolle „user“ und Akteur des Agenten.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Entwurf direkt anlegen | Struktur ändert den Arbeitsbereich dauerhaft; der Mensch soll sehen, was entsteht |
| Entwurf im Relay bauen | das Relay kennt weder Studio-Bausteine noch vorhandene Apps; der Kern läuft in der Seite |
| Ressourcen mit Abonnement | ohne Server-Push nicht sinnvoll; die Werkzeuge liefern immer den aktuellen Stand |

## Folgen

- Positiv: Ein Modell in LM Studio entwirft, prüft und reicht eine App ein; der Mensch gibt mit einem Klick frei.
- Positiv: Ressourcen und Prompts machen Einstiege in MCP-Programmen sichtbar, ohne neue Rechte.
- Negativ: Zwei offene Vorschläge derselben App sind möglich; der zweite scheitert bei der Freigabe am vergebenen Schlüssel.
- [OFFEN] Vorschläge, die eine bestehende App ergänzen (Studio-Entwurf statt neuer App).
