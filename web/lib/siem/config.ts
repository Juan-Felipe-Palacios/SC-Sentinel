// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Transporte de la cola SIEM (ADR-0036): https por defecto, syslog solo si se pide.

export type SiemTransport = 'https' | 'syslog';

export function siemTransport(env: NodeJS.ProcessEnv = process.env): SiemTransport {
  return env.SIEM_TRANSPORT?.trim().toLowerCase() === 'syslog' ? 'syslog' : 'https';
}
