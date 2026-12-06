import { describe, expect, it } from 'vitest';
import { onboardingComplete, onboardingSteps } from '../src/index.ts';

describe('Einrichtungshilfe (Stufe E4)', () => {
  const base = { records: 0, apps: 0, lastBackupAt: null, persisted: false, touch: false, standalone: false };
  it('Schritte haken sich anhand der Fakten ab', () => {
    expect(onboardingSteps(base).map((s) => `${s.id}:${s.done}`)).toEqual(['record:false', 'app:false', 'backup:false', 'persist:false']);
    const all = onboardingSteps({ ...base, records: 3, apps: 1, lastBackupAt: '2026-11-30T00:00:00.000Z', persisted: true });
    expect(onboardingComplete(all)).toBe(true);
  });
  it('iPhone/iPad: Home-Bildschirm statt Speicherschutz; ohne Storage-API kein Schutz-Schritt', () => {
    expect(onboardingSteps({ ...base, touch: true }).map((s) => s.id)).toEqual(['record', 'app', 'backup', 'home']);
    expect(onboardingSteps({ ...base, touch: true, standalone: true }).at(-1)!.done).toBe(true);
    expect(onboardingSteps({ ...base, persisted: null }).map((s) => s.id)).toEqual(['record', 'app', 'backup']);
  });
});
