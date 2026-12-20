# Variante A – Verlässlich zuerst

**Leitidee:** Keine großen neuen Bereiche. Alles, was gebaut ist, wird auf den eigenen Geräten nachgewiesen, abgesichert und dokumentiert.
1.0 kommt früh und bedeutet: „Ich kann meine Daten CUONG OS anvertrauen.“ Danach folgen kleine, gut geprüfte Schritte.

Zurück zur [Übersicht](README.md).

## Für wen und wann [EMPFEHLUNG]

- Wenn CUONG OS echte, wichtige Daten trägt (Projekte, Beziehungen, Dokumente) und ein Verlust teuer wäre.
- Wenn der Funktionsumfang für den Alltag schon reicht und eher Vertrauen fehlt als Funktionen.

## Etappen

| Version | Richtwert | Inhalt |
| --- | --- | --- |
| **0.7** | Januar | Neue Commits nach `main`. Gerätetest (`docs/geraetetest-0.1.md`, inkl. Punkt 19 Offline-Start) auf iPhone, iPad, Mac. Sync-Test im Tailscale-Netz mit Offline-Arbeit auf zwei Geräten. Befunde als Feedback-Einträge, Fehler beheben. |
| **0.8** | Februar | **Ende-zu-Ende-Verschlüsselung des Syncs:** Raum-Schlüssel nur auf den Geräten, Server sieht nur verschlüsselte Operationen und Dateien. Gerätebeitritt per Schlüssel oder QR-Code, Schlüssel im verschlüsselten Backup. Wiederherstellungstest: Server-Datenordner verloren, Gerät verloren, Backup zurückspielen. |
| **0.9** | März | **Aufräumen und Härten:** Update-Pfad mit echten Altdatenbanken, Integritätsprüfung beim Start, verständliche Fehlermeldungen, Benutzerhandbuch (deutsch, Kernabläufe englisch), Feature-Katalog nur mit nachgewiesenen Funktionen. Autonummer und Adresse aus ADR-0056, falls klein. |
| **1.0** | Ende März | Freigabe nach den Kriterien aus `roadmap-2027.md`, ergänzt um: verschlüsselter Sync nachgewiesen, Wiederherstellung auf jedem Zielgerät einmal durchgespielt. |
| **1.1** | April–Juni | Kleine Alltagsverbesserungen aus den Befunden der ersten Monate (Feedback-Liste als Taktgeber, nicht neue Bereiche). |
| **1.2** | Juli–September | Ein Schwerpunkt aus B, C oder D, ausgewählt nach Nutzungserfahrung. |
| **2.0** | Ende 2027 | Synchronisation von HTML-Apps, Vorlagen und Einstellungen; Jahresrückblick. |

## Was dafür wegfällt oder später kommt

- Neue große Bereiche (KI-Agenten, Integrationen, Push) erst nach 1.0.
- Automationen bei geschlossener App bleiben offen; sie widersprechen dem verschlüsselten Sync, solange der Server keinen Klartext sieht.

## Risiken [ANNAHME]

- Monatelang wenig sichtbarer Fortschritt; die Motivation hängt an Nachweisen statt an Funktionen.
- Ende-zu-Ende-Verschlüsselung ist der aufwendigste Teil; Fehler dort kosten Daten. Darum vorher ein ADR mit Bedrohungsmodell und
  Wiederherstellungsweg.

## Nötige Entscheidungen [OFFEN]

- ADR „Versionsplan 2027“.
- ADR „Ende-zu-Ende-Verschlüsselung des Syncs“ (Verfahren age/X25519 wie bei Backups naheliegend, Schlüsselverlust, Gerätebeitritt).

## Woran man Erfolg misst

- Zwei Geräte arbeiten eine Woche offline und gleichen ohne stillen Verlust ab.
- Jedes Zielgerät hat eine Wiederherstellung aus Backup und aus Server-Daten einmal bestanden.
- Kein offener Fehler mit Datenverlust; Feature-Katalog ohne unbelegte Funktionen.
