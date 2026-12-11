// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import {
  formatBlocklistUpdated,
  sortCidrDistribution,
  topSources,
  formatHistoryDate,
} from '../blocklist-stats-view';

describe('formatBlocklistUpdated', () => {
  it('devuelve «—» sin timestamp', () => {
    expect(formatBlocklistUpdated(null)).toBe('—');
    expect(formatBlocklistUpdated(undefined)).toBe('—');
  });

  it('devuelve «—» con un timestamp inválido', () => {
    expect(formatBlocklistUpdated('no-es-fecha')).toBe('—');
  });

  it('formatea una fecha ISO', () => {
    const formatted = formatBlocklistUpdated('2026-12-09T00:28:24Z');
    expect(formatted).not.toBe('—');
    expect(formatted.length).toBeGreaterThan(0);
  });
});

describe('sortCidrDistribution', () => {
  it('ordena por prefijo numérico', () => {
    const result = sortCidrDistribution({ '32': 5, '8': 1, '24': 3 });
    expect(result.map((item) => item.prefix)).toEqual([8, 24, 32]);
  });

  it('devuelve [] con entrada nula', () => {
    expect(sortCidrDistribution(null)).toEqual([]);
  });
});

describe('topSources', () => {
  it('ordena y limita', () => {
    const input = [
      { url: 'https://a', count: 1 },
      { url: 'https://b', count: 5 },
      { url: 'https://c', count: 3 },
    ];
    expect(topSources(input, 2).map((item) => item.url)).toEqual(['https://b', 'https://c']);
  });
});

describe('formatHistoryDate', () => {
  it('formatea fecha corta', () => {
    expect(formatHistoryDate('2026-09-11T23:45:49')).not.toBe('—');
  });

  it('devuelve — con fecha inválida', () => {
    expect(formatHistoryDate('no-es-fecha')).toBe('—');
  });
});
