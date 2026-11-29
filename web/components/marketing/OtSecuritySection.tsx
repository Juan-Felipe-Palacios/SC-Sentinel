// SC-Sentinel — OtSecuritySection: Ciberseguridad OT y Protocolos Industriales Pasivos
// Destaca soporte para Modbus/TCP, DNP3, IEC 60870-5-104 y Siemens S7comm con captura 100% pasiva.
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import {
  Cpu,
  ShieldCheck,
  Lock,
  Radio,
  AlertTriangle,
  Activity,
  Network,
  CheckCircle2,
} from "lucide-react";

const OT_PROTOCOLS = [
  {
    name: "Modbus / TCP",
    badge: "Puerto 502 · Industrial",
    color: "text-amber-400",
    border: "border-amber-500/25",
    bg: "bg-amber-500/5",
    desc: "Inspección pasiva de peticiones y respuestas maestro/esclavo. Registra códigos de función, excepciones y conteos sin leer valores de registros ni setpoints.",
  },
  {
    name: "DNP3",
    badge: "Puerto 20000 · Energía / Utilities",
    color: "text-sky-400",
    border: "border-sky-500/25",
    bg: "bg-sky-500/5",
    desc: "Análisis de tramas en subestaciones y telecontrol. Identifica roles outstation/master y anomalías de comunicación sin interferir con el lazo de control.",
  },
  {
    name: "IEC 60870-5-104",
    badge: "Puerto 2404 · SCADA / Grid",
    color: "text-emerald-400",
    border: "border-emerald-500/25",
    bg: "bg-emerald-500/5",
    desc: "Observación de comandos y telemetría SCADA sobre TCP/IP. Detecta desvíos de cadencia y accesos fuera de línea base en redes eléctricas y de agua.",
  },
  {
    name: "Siemens S7comm",
    badge: "Puerto 102 · PLCs / Manufactura",
    color: "text-purple-400",
    border: "border-purple-500/25",
    bg: "bg-purple-500/5",
    desc: "Disector pasivo para comunicación con PLCs Siemens S7. Audita códigos de función y sesiones de ingeniería manteniendo intacta la disponibilidad de planta.",
  },
];

const OT_GUARANTEES = [
  {
    icon: Radio,
    title: "Observación 100% Pasiva (SPAN / TAP)",
    desc: "El agente nunca responde, nunca inicia handshakes ni realiza escaneos activos sobre PLCs o RTUs. Cero riesgo de latencia o caída en procesos críticos.",
  },
  {
    icon: Lock,
    title: "Datos Clase C Nunca Salen de Planta",
    desc: "Valores de registros, direcciones de memoria, setpoints y payloads industriales permanecen estrictamente en el nodo local. A la nube solo viajan agregados y hashes HMAC.",
  },
  {
    icon: AlertTriangle,
    title: "Detección de Cruce IT / OT",
    desc: "Regla dedicada (ot_it_zone_crossing) que alerta cuando un host corporativo IT intenta comunicarse directamente con activos de la red industrial OT.",
  },
];

export default function OtSecuritySection() {
  return (
    <section id="ciberseguridad-ot" className="relative py-24 sm:py-32 border-b border-slate-800/80 bg-[#050a14] overflow-hidden">
      {/* Glow ambiental OT */}
      <div className="absolute top-1/3 left-1/4 w-[520px] h-[520px] bg-amber-500/5 blur-[130px] pointer-events-none rounded-full" />
      <div className="absolute bottom-0 right-1/4 w-[480px] h-[480px] bg-emerald-500/5 blur-[130px] pointer-events-none rounded-full" />

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Cabecera */}
        <div className="text-center max-w-3xl mx-auto mb-16">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3.5 py-1 text-xs font-mono uppercase tracking-[0.2em] text-amber-300 mb-4">
            <Cpu className="h-3.5 w-3.5" />
            Ciberseguridad Industrial · IT + OT
          </div>
          <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-100">
            Ahora también protegemos{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-400 via-orange-300 to-emerald-400">
              redes y protocolos OT
            </span>
            .
          </h2>
          <p className="mt-4 text-base sm:text-lg text-slate-400 leading-relaxed">
            SC-Sentinel incorpora dissectores pasivos en Rust para los principales protocolos industriales. Visibilidad completa sobre tus activos OT, cruces de zona IT/OT y alertas deterministas sin tocar jamás tus PLCs.
          </p>
        </div>

        {/* Grid de 4 Protocolos OT */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 mb-14">
          {OT_PROTOCOLS.map((proto) => (
            <article
              key={proto.name}
              className={`sc-card-glow rounded-2xl border ${proto.border} ${proto.bg} p-6 backdrop-blur-sm transition-all duration-300 hover:border-amber-400/40`}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <Network className={`h-5 w-5 ${proto.color}`} />
                <span className="rounded-full border border-slate-800 bg-slate-950/80 px-2.5 py-0.5 font-mono text-[10px] text-slate-300">
                  Pasivo
                </span>
              </div>
              <h3 className="font-display text-lg font-bold text-slate-100">{proto.name}</h3>
              <p className={`font-mono text-[10px] uppercase tracking-wider mt-0.5 ${proto.color}`}>
                {proto.badge}
              </p>
              <p className="mt-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                {proto.desc}
              </p>
            </article>
          ))}
        </div>

        {/* 3 Garantías de Ciberseguridad OT */}
        <div className="rounded-2xl border border-slate-800/90 bg-slate-950/80 p-6 sm:p-8 shadow-2xl backdrop-blur-xl">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8 pb-5 border-b border-slate-800">
            <div>
              <div className="flex items-center gap-2 font-mono text-xs text-emerald-400 uppercase tracking-widest">
                <ShieldCheck className="h-4 w-4" />
                Arquitectura Segura para Planta
              </div>
              <h3 className="font-display text-2xl font-bold text-slate-100 mt-1">
                Diseñado bajo reglas estrictas de Zero-Intrusión OT
              </h3>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300 shrink-0">
              <Activity className="h-3.5 w-3.5" />
              Mapa de Red OT en Dashboard
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {OT_GUARANTEES.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-5 space-y-2.5"
                >
                  <div className="inline-flex p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-amber-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h4 className="font-display text-base font-bold text-slate-100">{item.title}</h4>
                  <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">{item.desc}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-6 pt-5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 font-mono text-xs text-slate-400">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              PDU malformados descartados de forma segura (sin panics en ruta caliente)
            </span>
            <span className="text-amber-300">
              Inventario automático de activos OT + retención controlada
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
