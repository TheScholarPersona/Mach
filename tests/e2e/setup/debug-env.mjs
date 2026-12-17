// In der CI die Ausgaben des Browser-Prozesses mitschreiben (Diagnose, falls der Browser abstürzt).
// Muss vor „playwright“ geladen werden, weil das Protokoll beim Laden eingerichtet wird.
if (process.env.CI && !process.env.DEBUG) process.env.DEBUG = 'pw:browser';
