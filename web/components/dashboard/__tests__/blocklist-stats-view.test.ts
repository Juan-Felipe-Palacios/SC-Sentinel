// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import { formatBlocklistUpdated } from '../blocklist-stats-view';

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
