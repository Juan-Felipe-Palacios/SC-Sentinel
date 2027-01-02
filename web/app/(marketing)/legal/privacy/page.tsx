// SC-Sentinel — Política de privacidad (M3 Task 6, publicada con sign-off del equipo, nov 2026).
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import Link from "next/link";

export const metadata = {
  metadataBase: new URL("https://sc-sentinel.vercel.app"),
  title: "SC-Sentinel — Política de privacidad",
  description:
    "Qué datos procesa SC-Sentinel, qué no se recoge, cómo se aplica la anonimización y la retención, y qué terceros intervienen.",
  alternates: {
    canonical: "https://sc-sentinel.vercel.app/legal/privacy",
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: "SC-Sentinel — Política de privacidad",
    description:
      "El sistema procesa señales agregadas por diseño: sin paquetes crudos, sin contenido de tráfico, sin venta de datos.",
    url: "https://sc-sentinel.vercel.app/legal/privacy",
    siteName: "SC-Sentinel",
    locale: "es_AR",
    type: "website",
  },
};

const retention = [
  ["Ventanas/snapshots (flow_windows)", "7 días"],
  ["Estadísticas por host (host_stats)", "7 días"],
  ["Alertas", "30 días"],
  ["Auditoría de mutaciones administrativas (admin_audit_log)", "90 días"],
  ["Salud del agente (agent_health)", "7 días"],
  ["Insights de IA", "15 días"],
  ["Registro de batches (idempotencia)", "2 días"],
  ["Blacklist gestionada (reglas del operador)", "90 días"],
  ["Fallos de autenticación (security_auth_failures)", "7 días"],
  ["Estado de alertas y entregas por canal (security_alert_state)", "90 días sin actualizar"],
  ["Auditoría de exportaciones (export_logs; CSV, XLSX y PDF)", "90 días"],
  ["Conversaciones y mensajes de chat (chat_conversations, chat_messages)", "30 días"],
  ["Accesos a páginas de confianza (trust_page_access_logs)", "90 días"],
  ["Tendencias diarias agregadas (daily_trends)", "90 días"],
  ["Cola de eventos SIEM (siem_outbox)", "7 días"],
  ["Reglas de alertas configurables (alert_rules)", "Hasta su eliminación"],
  ["Estado de reglas de alertas (alert_rule_state)", "90 días"],
  ["Candidatos de anomalía (anomaly_candidates)", "30 días"],
  ["Comandos de línea base (baseline_commands)", "30 días"],
  ["Inventario de dispositivos de la red local (device_inventory: IP, hostname, MAC, modelo, fabricante, tipo y SO)", "30 días"],
];

const terceros = [
  ["Vercel", "Hosting y ejecución de la aplicación", "HTTP cifrado (HTTPS); aplica su DPA estándar."],
  ["Neon", "Base de datos Postgres gestionada", "Almacenamiento de señales agregadas; aplica el DPA de Neon."],
  ["OpenRouter", "Procesamiento temporal para el análisis IA", "Solo recibe hechos agregados normalizados (sin PII cruda)."],
  ["MaxMind (GeoLite2)", "Geolocalización off-line", "La base .mmdb se consulta en el nodo local; no hay consultas online."],
];

export default function Privacy() {
  return (
    <article className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
      <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
        Legal · Strategic Connex
      </p>
      <h1 className="mt-4 font-display text-3xl font-semibold leading-tight tracking-tight text-sc-text sm:text-4xl">
        Política de privacidad
      </h1>
      <p className="mt-3 text-sm text-sc-text-muted">Última actualización: diciembre de 2026.</p>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">1. Qué datos recoge el sistema</h2>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          SC-Sentinel está diseñado para procesar señales agregadas de tráfico de red. El sistema distingue dos orígenes:
        </p>
        <h3 className="font-display text-base font-semibold text-sc-text">Del nodo local (agente)</h3>
        <ul className="list-disc space-y-1 pl-6 text-sm leading-relaxed text-sc-text-muted">
          <li>Señales agregadas por ventana de 30 segundos: conteos de bytes y paquetes, puertos y protocolos dominantes, cantidad de hosts distintos y países, y alertas generadas por reglas locales.</li>
          <li>Métricas de salud del agente: paquetes vistos y descartados, errores de parseo, profundidad de cola, uso de CPU/memoria y estado del spool local.</li>
        </ul>
        <h3 className="font-display text-base font-semibold text-sc-text">Identificadores</h3>
        <ul className="list-disc space-y-1 pl-6 text-sm leading-relaxed text-sc-text-muted">
          <li>Clave de host hasheada (`host_key`, HMAC truncada) como único identificador de host en la nube. <strong>A partir de la versión nueva del agente</strong> (posterior a la 0.1.12), la IP textual, el nombre de host y la MAC no salen del nodo: el agente anula `ip_display` antes de serializar. La 0.1.12 y anteriores todavía envían `ip_display` cuando <code>anonymize_hosts=false</code> y `device.hostname` en cada sync; el endpoint de ingest los anula y no los persiste (clase C, §8 de `AGENTS.md`). El panel no muestra esa IP ni resuelve DNS inverso sobre el valor.</li>
          <li>En la versión nueva, <code>anonymize_hosts</code> ya no cambia lo que llega a la nube: con <code>true</code> el agente ni siquiera construye `ip_display`; con <code>false</code> lo usa solo del lado local. En la 0.1.12 y anteriores, <code>false</code> hacía viajar la IP (contrato <code>ingest-api.v1.md</code>).</li>
          <li>Identificadores técnicos del dispositivo (<code>device_id</code>, versión del agente) para administrar el enrollment.</li>
        </ul>
        <h3 className="font-display text-base font-semibold text-sc-text">Del sitio público</h3>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          La landing no recaba datos personales: no hay formularios ni campos que recojan información del
          visitante. El contacto se realiza por el perfil de LinkedIn del responsable (ver{" "}
          <Link className="text-sc-accent hover:text-[#7dd3fc]" href="/contacto">/contacto</Link>), una plataforma
          de un tercero: lo que se escriba allí queda en LinkedIn bajo su propia política y no se copia a
          nuestros sistemas.
        </p>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">2. Qué no recoge</h2>
        <ul className="list-disc space-y-1 pl-6 text-sm leading-relaxed text-sc-text-muted">
          <li>Paquetes crudos ni contenido de tráfico: nunca se envían ni se guardan.</li>
          <li>Flujos individuales: solo agregación por ventanas.</li>
          <li>IPs reales, nombres de host ni MAC persistidos en la nube: la versión nueva del agente no los envía; la 0.1.12 y anteriores los envían, pero el ingest los anula y no los guarda.</li>
          <li>Credenciales en claro: el token del agente se guarda como hash SHA-256; el texto en claro se muestra una única vez al crearlo o rotarlo.</li>
        </ul>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">3. Retención</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm leading-relaxed text-sc-text-muted">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-[0.18em] text-sc-text-muted">
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Dato</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Retención</th>
              </tr>
            </thead>
            <tbody>
              {retention.map(([dato, plazo]) => (
                <tr key={dato}>
                  <td className="border-b sc-hairline py-2 pr-4">{dato}</td>
                  <td className="border-b sc-hairline py-2">{plazo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Los plazos de retención y los topes de exportación se configuran por entorno
          (<code>RETENTION_FLOW_WINDOWS_DAYS</code>, <code>RETENTION_DAILY_TRENDS_DAYS</code>,{" "}
          <code>RETENTION_SIEM_OUTBOX_DAYS</code>, <code>RETENTION_ALERT_RULE_STATE_DAYS</code>,{" "}
          <code>EXPORT_PDF_ROW_LIMIT</code> y <code>EXPORT_TABULAR_ROW_LIMIT</code>); los valores de la tabla son
          los de por defecto. Un valor inválido impide el arranque del servidor.
        </p>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Las mutaciones administrativas (alta, rotación, revocación y eliminación de dispositivos,
          páginas de confianza, reglas de alertas, decisiones de anomalías y entradas de blacklist)
          se auditan en <code>admin_audit_log</code> durante 90 días: actor, acción, objetivo, ruta,
          método y una IP anonimizada (IPv4 /24 o IPv6 /64). Nunca se guardan tokens, secretos ni
          contraseñas.
        </p>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          La purga es automática, todos los días a las 03:00 UTC. Si el spool local del agente supera su cota
          (500 MB / 7 días), se descartan primero los datos más antiguos (FIFO) y la pérdida queda reflejada
          en la salud del agente: nunca es una pérdida silenciosa.
        </p>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          La exportación en PDF solo incluye agregados de resumen y alertas (fecha, severidad, regla, título y
          estado); no incluye nombres de host, IP, MAC ni identificadores del dispositivo.
        </p>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Las tendencias diarias (daily_trends) son agregados de clase A/B por día y dispositivo: bytes,
          paquetes, cantidad de hosts observados, ventanas, alertas por severidad y una marca de totales
          completos. No guardan nombres de host, IP, MAC ni contenido de tráfico.
        </p>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Para las alertas de seguridad enviadas a Slack o Teams se conserva por 90 días el estado de entrega
          por canal (estado, intentos, último error y fecha), asociado al identificador técnico del dispositivo.
          Los mensajes enviados solo incluyen tipo de evento, severidad, detalle y ventana temporal; nunca IP,
          host, MAC ni el identificador del dispositivo.
        </p>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">4. Terceros que intervienen</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm leading-relaxed text-sc-text-muted">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-[0.18em] text-sc-text-muted">
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Tercero</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Rol</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Nota</th>
              </tr>
            </thead>
            <tbody>
              {terceros.map(([tercero, rol, nota]) => (
                <tr key={tercero}>
                  <td className="border-b sc-hairline py-2 pr-4">{tercero}</td>
                  <td className="border-b sc-hairline py-2 pr-4">{rol}</td>
                  <td className="border-b sc-hairline py-2">{nota}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Ley aplicable: Ley 25.326 de Protección de Datos Personales (Argentina). El sitio no publica formularios
          de recolección; la consulta enviada por LinkedIn queda alcanzada por ese marco en lo que respecta al
          responsable del tratamiento.
        </p>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">5. Seguridad</h2>
        <ul className="list-disc space-y-1 pl-6 text-sm leading-relaxed text-sc-text-muted">
          <li>Autenticación: token de agente rotable + cookie de administración firmada (HS256, httpOnly). La demo pública usa una cookie de visitante httpOnly de 1 h, sin datos personales.</li>
          <li>Transporte: HTTPS only; payload comprimido (gzip) con límite de 128 KB.</li>
          <li>Los logs no incluyen tokens completos, encabezado Authorization ni payloads crudos.</li>
          <li>Anonimización integrada <code>anonymize_hosts</code> (HMAC truncada) — ver también <Link className="text-sc-accent hover:text-[#7dd3fc]" href="/security">/security</Link>.</li>
        </ul>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">6. Derechos y contacto</h2>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          El responsable del tratamiento es <strong>Strategic Connex</strong>. Los titulares de los datos procesados
          por el sistema pueden solicitar acceso, actualización o supresión escribiendo por{" "}
          <Link className="text-sc-accent hover:text-[#7dd3fc]" href="/contacto">/contacto</Link> (perfil de
          LinkedIn del responsable).
        </p>
        <p className="mt-6 text-xs leading-relaxed text-sc-text-muted">
          SC-Sentinel es software propietario de Strategic Connex. Esta política puede actualizarse; la versión
          vigente es la publicada en esta ruta.
        </p>
      </section>
    </article>
  );
}
