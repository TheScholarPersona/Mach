import { describe, expect, it } from 'vitest';
import { zoneAwayFromMidnight } from '../../tests/e2e/setup/no-midnight.mjs';

// Uhr in einer Zeitzone mit festem Abstand zu UTC, unabhängig von der Zeitzone des Rechners
const clock = (utcHour, minute, offset) => ({ getUTCHours: () => utcHour, getMinutes: () => minute, getHours: () => (utcHour + offset + 24) % 24 });
const hourIn = (zone, utcHour, minute) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(Date.UTC(2027, 0, 1, utcHour, minute))));

describe('E2E ohne Tageswechsel (Feedback F-011)', () => {
  it('lässt die Zeitzone unverändert, solange mehr als 45 Minuten bis Mitternacht bleiben', () => {
    expect(zoneAwayFromMidnight(clock(0, 0, 0))).toBeNull();
    expect(zoneAwayFromMidnight(clock(12, 30, 0))).toBeNull();
    expect(zoneAwayFromMidnight(clock(23, 14, 0))).toBeNull();
    expect(zoneAwayFromMidnight(clock(23, 30, 1))).toBeNull();
  });

  it('wählt kurz vor Mitternacht in jeder Ausgangszone eine Zone, in der es nach 22 Uhr ist', () => {
    expect(zoneAwayFromMidnight(clock(23, 57, 0))).toBe('Etc/GMT+1');
    for (let offset = -12; offset <= 14; offset++) {
      const utcHour = (23 - offset + 48) % 24;
      for (const minute of [15, 59]) {
        const zone = zoneAwayFromMidnight(clock(utcHour, minute, offset));
        expect(hourIn(zone, utcHour, minute), `Abstand ${offset}, Zone ${zone}`).toBe(22);
      }
    }
  });
});
