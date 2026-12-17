# ADR-0076: Lokale KI über eine OpenAI-kompatible Schnittstelle (LM Studio, Ollama) für das AI Handover

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (Einstellung `localAi` im Arbeitsbereich; ausgeschaltet geht keine Anfrage hinaus)
- **Erweitert:** ADR-0018 (KI als optionaler Adapter), ADR-0046 (Netz-Freigaben), ADR-0062 (AI Handover), ADR-0069 (Rückweg)

## Kontext

Das AI Handover (ADR-0062) wird kopiert und in ein Sprachmodell eingefügt; die Antwort kommt über den Rückweg (ADR-0069) zurück.
Der Anwender möchte ein lokales Modell in LM Studio direkt nutzen, ohne Kopieren und ohne dass Daten den Rechner verlassen.
LM Studio, Ollama, llama.cpp und vLLM bieten dieselbe OpenAI-kompatible Schnittstelle (`/v1/models`, `/v1/chat/completions`).
ADR-0062 hatte einen direkten Aufruf zurückgestellt, weil er Schlüssel und Netzfreigabe braucht; lokal entfällt beides.

## Entscheidung

1. [FEST] **Ein Adapter für die OpenAI-kompatible Schnittstelle** (`packages/app-service/src/local-ai.ts`, reine Funktionen; der
   Netzaufruf läuft über den vorhandenen HTTP-Port im Worker). Kein Anbieter-SDK, keine neue Abhängigkeit.
2. [FEST] **Einstellungen im Arbeitsbereich** (`localAi`: Adresse, Modell, eingeschaltet), Seite „Integrationen → Lokale KI“.
   Standard `http://localhost:1234` (LM Studio). Die Adresse muss unter den Netz-Freigaben stehen (ab Werk localhost); die
   Netzwerkregel (CSP) begrenzt den Aufruf zusätzlich. Speichern nur als Designer. Kein Schlüsselfeld: lokale Server brauchen keinen.
3. [FEST] **Senden nur auf Knopfdruck** („An lokale KI senden“ im Handover-Dialog, nur wenn eingeschaltet). Gesendet wird genau
   das Handover der Vorschau mit einem kurzen Systemhinweis, Temperatur 0,2, ohne Streaming, Zeitgrenze 10 Minuten.
   Ohne festgelegtes Modell gilt das erste, das der Server meldet (Einbettungsmodelle ausgenommen).
4. [FEST] **Antwort in den Rückweg**: Die Antwort öffnet „Antwort übernehmen“; enthält sie den JSON-Block mit „aenderungen“,
   wird sofort geprüft. Übernommen wird weiterhin nur, was der Anwender auswählt (ADR-0069). Denkschritte (`<think>…</think>`)
   werden entfernt. CUONG OS speichert die Antwort nicht.
5. [EMPFEHLUNG] Fehlermeldungen nennen die übliche Ursache: Server nicht gestartet oder „Enable CORS“ aus (LM Studio),
   `OLLAMA_ORIGINS` (Ollama), kein Modell geladen, Kontextlänge zu klein (Meldung des Servers wird durchgereicht).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Nur Kopieren (ADR-0062) | bleibt möglich; für lokale Modelle unnötig umständlich |
| Agent außerhalb über das Relay (ADR-0047, ADR-0060) | bleibt möglich; braucht ein eigenes Programm |
| Cloud-Anbieter mit Schlüssel | widerspricht „lokal zuerst“; Schlüsselverwaltung im Browser ist eigene Entscheidung |
| `AIPort.generateDefinition` (ADR-0018) jetzt umsetzen | anderer Zweck (Definitionsentwürfe); bleibt offen |
| Streaming der Antwort | mehr Code im Worker-Protokoll; die Antwort wird ohnehin als Ganzes geprüft |

## Folgen

- Positiv: Handover und Rückweg mit einem lokalen Modell in einem Schritt; keine Daten verlassen den Rechner.
- Negativ: Nur am Rechner mit dem Modell (nicht iPhone/Safari ohne erreichbaren Server); kleine Modelle halten das JSON-Format nicht immer ein.
- [OFFEN] Abbrechen einer laufenden Anfrage, Streaming, Definitionsentwürfe über denselben Adapter.
