// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Valida la configuración de retención y exportación al arrancar el servidor.

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { readRetentionConfig } = await import('./lib/config/retention');
    readRetentionConfig();
  }
}
