import { describe, expect, it } from 'vitest';
import {
  bucketLabel,
  formatCompact,
  formatCost,
  formatDelta,
  formatDuration,
  formatShare,
  niceTicks,
  periodRange,
} from '../../src/renderer/src/features/usage/format';

// Intl insère des espaces insécables : on les normalise pour comparer.
const plain = (s: string | null) => s?.replace(/[\u202f\u00a0]/g, ' ') ?? null;

describe('formats de la page Consommation', () => {
  it('abrège les grands nombres à la française', () => {
    expect(plain(formatCompact(950))).toBe('950');
    expect(plain(formatCompact(12_340))).toBe('12,3 k');
    expect(plain(formatCompact(4_200_000))).toBe('4,2 M');
    expect(plain(formatCompact(1_100_000_000))).toBe('1,1 Md');
  });

  it('affiche l’équivalent API en dollars, et les sommes infimes comme telles', () => {
    expect(plain(formatCost(12.345))).toBe('12,35 $');
    expect(plain(formatCost(0))).toBe('0,00 $');
    expect(plain(formatCost(0.001))).toBe('< 0,01 $');
  });

  it('écrit les durées, les parts et les évolutions', () => {
    expect(formatDuration(null)).toBe('—');
    expect(plain(formatDuration(850))).toBe('850 ms');
    expect(formatDuration(4200)).toBe('4,2 s');
    expect(formatDuration(125_000)).toBe('2 min 05 s');
    expect(plain(formatShare(1, 3))).toBe('33 %');
    expect(plain(formatShare(1, 500))).toBe('< 1 %');
    expect(plain(formatShare(0, 0))).toBe('0 %');
    expect(plain(formatDelta(150, 100))).toBe('+50 %');
    expect(plain(formatDelta(50, 100))).toBe('−50 %');
    expect(formatDelta(100, 100)).toBe('=');
    expect(formatDelta(5, 0)).toBe('nouveau');
    expect(formatDelta(5, null)).toBeNull();
  });

  it('gradue les axes avec des valeurs rondes qui couvrent le maximum', () => {
    expect(niceTicks(0)).toEqual([0]);
    expect(niceTicks(152_000)).toEqual([0, 50_000, 100_000, 150_000, 200_000]);
    expect(niceTicks(9)).toEqual([0, 2.5, 5, 7.5, 10]);
  });

  it('nomme la période et les intervalles de la courbe', () => {
    const to = new Date(2026, 11, 2, 15).toISOString();
    expect(plain(periodRange({ from: new Date(2026, 10, 3).toISOString(), to, firstEventAt: null }))).toBe(
      'Du 3 nov. au 2 déc. 2026',
    );
    expect(plain(periodRange({ from: null, to, firstEventAt: new Date(2025, 10, 3).toISOString() }))).toBe(
      'Depuis le 3 nov. 2025',
    );
    expect(periodRange({ from: null, to, firstEventAt: null })).toBe('Aucune requête enregistrée');
    expect(plain(bucketLabel('2026-12-02', 'day').long)).toBe('Mercredi 2 décembre');
    expect(plain(bucketLabel('2026-11-30', 'week').long)).toBe('Semaine du 30 nov. 2026');
    expect(plain(bucketLabel('2026-12-01', 'month').short)).toBe('déc. 2026');
  });
});
