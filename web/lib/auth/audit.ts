// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Auditoría de accesos de emergencia con ADMIN_SECRET (ADR-0029).
// Nunca registra el valor del secreto ni encabezados completos.

export type AdminSecretOutcome = 'allowed' | 'denied';

export interface AdminSecretUseInput {
  route: string;
  method: string;
  outcome: AdminSecretOutcome;
  at: string;
}

/** Emite un log estructurado JSON sin el valor del secreto. */
export function recordAdminSecretUse(input: AdminSecretUseInput): void {
  console.log(
    JSON.stringify({
      event: 'admin_secret_used',
      actor: 'admin_secret',
      route: input.route,
      method: input.method,
      outcome: input.outcome,
      at: input.at,
    })
  );
}
