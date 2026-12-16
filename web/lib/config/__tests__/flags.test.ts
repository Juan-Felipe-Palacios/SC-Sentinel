import { describe, expect, it } from 'vitest';
import {
  FEATURE_FLAGS,
  FeatureFlagConfigError,
  featureNotFoundResponse,
  isFeatureEnabled,
} from '@/lib/config/flags';

describe('flags', () => {
  it('declara las once banderas de v0.1.18', () => {
    expect(FEATURE_FLAGS).toEqual([
      'FEATURE_RBAC',
      'FEATURE_PDF',
      'FEATURE_TEAMS',
      'FEATURE_TRENDS',
      'FEATURE_MULTIDEVICE',
      'FEATURE_SIEM',
      'FEATURE_AUTO_UPDATE',
      'FEATURE_ALERT_RULES',
      'FEATURE_PLANS',
      'FEATURE_ML',
      'FEATURE_OPENAPI',
    ]);
  });

  it('apaga la bandera cuando está ausente o vale 0', () => {
    expect(isFeatureEnabled('FEATURE_RBAC', {})).toBe(false);
    expect(isFeatureEnabled('FEATURE_RBAC', { FEATURE_RBAC: '0' })).toBe(false);
  });

  it('activa la bandera solo cuando vale 1', () => {
    expect(isFeatureEnabled('FEATURE_RBAC', { FEATURE_RBAC: '1' })).toBe(true);
  });

  it('rechaza cualquier otro valor con un error de configuración', () => {
    for (const value of ['true', 'yes', '', '2']) {
      expect(() => isFeatureEnabled('FEATURE_RBAC', { FEATURE_RBAC: value })).toThrow(
        FeatureFlagConfigError,
      );
    }
    expect(() => isFeatureEnabled('FEATURE_PDF', { FEATURE_PDF: 'on' })).toThrow(
      /FEATURE_PDF.*"on"/,
    );
  });

  it('devuelve 404 como guardia de route handler', async () => {
    const response = featureNotFoundResponse('FEATURE_SIEM');
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'not_found',
      feature: 'FEATURE_SIEM',
    });
  });
});
