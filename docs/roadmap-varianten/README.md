# Roadmap-Varianten 2027 – vier Wege zur Auswahl

**Stand: 19. Dezember 2026 · Entscheidungsgrundlage.** Gewählt wurde am 20. Dezember 2026 **A, danach B**; verbindlich ist
[ADR-0099](../adr/0099-versionsplan-2027.md). Seit dem 2. Januar 2027 gilt
[ADR-0114](../adr/0114-versionsplan-2027-drei-spruenge.md) mit drei Sprüngen auf dem Anwendungsserver, umgesetzt in
[roadmap-2027.md](../roadmap-2027.md). Die Varianten bleiben als Nachweis der Abwägung; C und D sind zurückgestellt, nicht verworfen.

## Gemeinsamer Ausgangspunkt [FEST]

- PR #11 ist in `main` (`724b98e`): Sync, Befehlsmenü, Aufgaben, Kalender, Dokumente, KI-Assistent, Automationen mit Probelauf und Freigaben.
- Danach gebaut, noch nicht in `main`: SharePoint-Paket (ADR-0095), Planung für Tag und Woche (ADR-0096), Jahresplanung (ADR-0097),
  Offline-Start (ADR-0098).
- [OFFEN] Nicht nachgewiesen: Gerätetest auf iPhone, iPad und Mac, Sync im Tailscale-Netz, Wiederherstellung auf den Zielgeräten.
- [OFFEN] Ungeklärt: Abgleich mit ADR-0056, Ende-zu-Ende-Verschlüsselung des Syncs, Automationen bei geschlossener App,
  Integrationen (`forge-cli`, Node-RED).

**Jede Variante beginnt mit demselben Pflichtteil im Januar:** neue Commits nach `main` bringen, Gerätetest und Sync-Test auf den
eigenen Geräten, Befunde beheben. Ohne diesen Nachweis ist keine der Varianten belastbar.

## Die vier Varianten

| | Leitidee | 1.0 im | Größter Gewinn | Größtes Risiko |
| --- | --- | --- | --- | --- |
| **[A – Verlässlich zuerst](a-verlaesslich-zuerst.md)** | Wenig Neues, alles Vorhandene belastbar machen, früh 1.0 | März | Vertrauen in die eigenen Daten | Wenig Sichtbares für Monate |
| **[B – iPhone und Alltag](b-iphone-und-alltag.md)** | CUONG OS wird das Werkzeug, das man täglich in der Hand hat | Mai | Tägliche Nutzung unterwegs | Safari-Grenzen; Gerätetests sind Handarbeit |
| **[C – KI als Kopilot](c-ki-kopilot.md)** | Lokale KI findet, fasst zusammen, schlägt vor und erledigt nach Freigabe | Juni | Größter Hebel bei viel Wissen | Abhängigkeit von lokaler Hardware; Kontrolle der Schreibaktionen |
| **[D – Offen und verbunden](d-offen-und-verbunden.md)** | CUONG OS als Knoten zwischen Microsoft 365, Node-RED, Skripten und anderen Geräten | April | Passt in die Arbeitsumgebung | Mehr Angriffsfläche und Pflegeaufwand |

## Vergleich nach Kriterien [EMPFEHLUNG]

Bewertung: ●●● stark, ●● mittel, ● gering.

| Kriterium | A | B | C | D |
| --- | --- | --- | --- | --- |
| Datensicherheit und Vertrauen | ●●● | ●● | ●● | ● |
| Nutzen im Alltag | ●● | ●●● | ●● | ●● |
| Nutzen für Wissensarbeit | ● | ● | ●●● | ●● |
| Nutzen im beruflichen Umfeld | ● | ● | ●● | ●●● |
| Aufwand (weniger ist besser) | ●●● | ●● | ● | ● |
| Passt zu ADR-0056 | ●● | ● | ●●● (KI) | ●●● (Integrationen) |
| Abhängig von Gerätetests | ●●● | ●●● | ● | ● |
| Neue Abhängigkeiten oder Dienste | keine | Push-Dienst (optional) | lokale KI (vorhanden) | Relay, CLI, ggf. Graph-API |

## Was alle Varianten gleich lassen [FEST]

- Local-first, SQLite, eine einzelne HTML-Datei (ADR-0021); Begleitdateien bleiben optional.
- Jede Datenänderung als Command im Journal; Kernfunktionen ohne KI nutzbar.
- Sync-Server ohne Fachlogik; eine Erweiterung braucht ein ADR.
- Keine Fahrzeug- oder Immobilienverwaltung (ADR-0056).

## Kombinieren statt wählen [EMPFEHLUNG]

Die Varianten schließen sich nicht aus; sie legen fest, **was zuerst kommt**. Naheliegend:

1. **Januar bis März: A** als Fundament (Gerätenachweis, Wiederherstellung, Ende-zu-Ende-Verschlüsselung, 1.0).
2. **Danach: B oder C** als Schwerpunkt, je nachdem, ob CUONG OS vor allem unterwegs (B) oder am Schreibtisch mit viel Wissen (C) genutzt wird.
3. **D nur gezielt**, wenn ein konkreter Arbeitsablauf es braucht (z. B. SharePoint in beide Richtungen), nicht als eigene Etappe.

## Entscheidungen, die die Wahl auslöst [OFFEN]

- Neues ADR „Versionsplan 2027“ ersetzt ADR-0056 Punkt 1 (für jede Variante).
- A, B: ADR zur Ende-zu-Ende-Verschlüsselung des Syncs (Schlüssel, Gerätebeitritt, Wiederherstellung).
- B: ADR zu Erinnerungen per Web Push (wer sendet, welche Daten verlassen das Gerät).
- C: ADR zur Ausführung von KI-Vorschlägen (Umfang, Freigaben, Protokoll) und zum lokalen Suchindex mit Embeddings.
- D: ADR zu `forge-cli`, Node-RED und zur Rückrichtung SharePoint → CUONG OS.

Zur Auswahl genügt eine Antwort wie „A, dann C“. Danach schreibe ich das ADR und passe `roadmap-2027.md` an.
