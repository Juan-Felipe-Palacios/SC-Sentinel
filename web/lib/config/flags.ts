import { NextResponse } from 'next/server';

/** Banderas de la web para las mejoras de v0.1.18. Por defecto, apagadas. */
export const FEATURE_FLAGS = [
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
] as const;

export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

type FeatureEnv = Readonly<Record<string, string | undefined>>;

export class FeatureFlagConfigError extends Error {
  readonly flag: string;
  readonly value: string;

  constructor(flag: string, value: string) {
    super(`Valor inválido para ${flag}: "${value}". Solo se admite '1' o '0'.`);
    this.name = 'FeatureFlagConfigError';
    this.flag = flag;
    this.value = value;
  }
}

/**
 * Solo `'1'` activa la bandera. `'0'` o ausente la apaga. Cualquier otro valor
 * es un error de configuración.
 */
export function isFeatureEnabled(name: FeatureFlag, env: FeatureEnv = process.env): boolean {
  const value = env[name];
  if (value === undefined || value === '0') {
    return false;
  }
  if (value === '1') {
    return true;
  }
  throw new FeatureFlagConfigError(name, value);
}

/** Guardia de route handlers: con la bandera apagada se responde 404. */
export function featureNotFoundResponse(name: FeatureFlag): NextResponse {
  return NextResponse.json({ error: 'not_found', feature: name }, { status: 404 });
}
