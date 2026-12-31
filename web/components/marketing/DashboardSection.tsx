// SC-Sentinel — DashboardSection: interactive mockup + real captures of each dashboard card
// Copyright (c) 2026 Strategic Connex. All rights reserved.
import Link from "next/link";
import DashboardPreview from "./DashboardPreview";
import {
  Activity,
  BarChart3,
  Cpu,
  Globe2,
  Layers,
  Lock,
  Network,
  Search,
  Server,
  ShieldAlert,
  ArrowRight,
  Eye,
  LineChart,
} from "lucide-react";

interface DashboardCardDoc {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  imageAlt: string;
  icon: typeof Activity;
  accent: string;
  border: string;
  bg: string;
  purpose: string;
  visualization: string;
  highlights: string[];
}

function getDashboardCards(locale: "es" | "en"): DashboardCardDoc[] {
  const isEn = locale === "en";
  return [
    {
      id: "agent-health",
      title: isEn ? "Capture agent and NetFlow / IPFIX collector" : "Agente de Captura y Colector NetFlow / IPFIX",
      subtitle: isEn ? "Local daemon health and report export" : "Salud del daemon local y exportación de reportes",
      image: "/images/dashboard/agent-health.jpg",
      imageAlt: isEn
        ? "Capture of the health panel of the capture agent and the NetFlow/IPFIX collector in SC-Sentinel"
        : "Captura del panel de salud del agente de captura y colector NetFlow/IPFIX en SC-Sentinel",
      icon: Activity,
      accent: "text-emerald-400",
      border: "border-emerald-500/25",
      bg: "bg-emerald-500/5",
      purpose: isEn
        ? "Monitors in real time the operational integrity of the local Rust agent and of the network flow collector (NetFlow v9 / IPFIX), and enables direct export of summaries, hosts and alerts in CSV or XLSX."
        : "Supervisa en tiempo real la integridad operativa del agente local en Rust y del colector de flujos de red (NetFlow v9 / IPFIX), además de habilitar la exportación directa de resúmenes, hosts y alertas en formato CSV o XLSX.",
      visualization: isEn
        ? "Shows online capture status, captured and dropped packets, drop rate, parse errors, queue depth and local spool usage; below it breaks down received datagrams, cached templates and normalized flows."
        : "Muestra el estado de captura en línea, paquetes capturados, descartados, tasa de descarte, errores de parseo, profundidad de cola y uso del spool local; debajo desglosa datagramas recibidos, templates en caché y flujos normalizados.",
      highlights: isEn ? ["Online capture", "NetFlow / IPFIX", "CSV and XLSX export"] : ["Captura en línea", "NetFlow / IPFIX", "Exportación CSV y XLSX"],
    },
    {
      id: "kpi-summary",
      title: isEn ? "Consolidated network KPIs" : "KPIs Consolidados de Red",
      subtitle: isEn ? "Quantitative summary of the active time window" : "Resumen cuantitativo de la ventana temporal activa",
      image: "/images/dashboard/kpi-summary.png",
      imageAlt: isEn
        ? "Capture of the 4 KPI cards: Total Bytes, Total Packets, Alerts and Unique Hosts"
        : "Captura de las 4 tarjetas KPI de Bytes Totales, Paquetes Totales, Alertas y Hosts Únicos",
      icon: BarChart3,
      accent: "text-sky-400",
      border: "border-sky-500/25",
      bg: "bg-sky-500/5",
      purpose: isEn
        ? "Gives an immediate reading of traffic volume, packet load, triggered alerts and the reach of observed endpoints during the selected time range."
        : "Ofrece una lectura inmediata del volumen de tráfico, la carga de paquetes, las alertas disparadas y el alcance de endpoints observados durante el rango temporal seleccionado.",
      visualization: isEn
        ? "Four metric cards with inbound/outbound byte breakdown (↑ / ↓), count of aggregated 30s windows, severity chips per alert (critical, high, medium, low, info) and total observed countries."
        : "Cuatro tarjetas métricas con desglose de bytes de entrada/salida (↑ / ↓), conteo de ventanas de 30 s agregadas, chips de severidad por alerta (crítica, alta, media, baja, info) y total de países observados.",
      highlights: isEn ? ["Bytes in/out", "Aggregated windows", "Severity chips"] : ["Bytes In/Out", "Ventanas agregadas", "Chips de severidad"],
    },
    {
      id: "ai-analysis",
      title: isEn ? "AI analysis · RAG copilot" : "Análisis IA · Copiloto RAG",
      subtitle: isEn ? "Cognitive synthesis in batches every 30 seconds" : "Síntesis cognitiva por lotes cada 30 segundos",
      image: "/images/dashboard/ai-analysis.jpg",
      imageAlt: isEn
        ? "Capture of the AI analysis panel with synthetic diagnosis, findings and recommendations"
        : "Captura del panel Análisis IA con diagnóstico sintético, hallazgos y recomendaciones",
      icon: Cpu,
      accent: "text-purple-400",
      border: "border-purple-500/25",
      bg: "bg-purple-500/5",
      purpose: isEn
        ? "Translates aggregated signals and deterministic alerts into a clear diagnosis for the operator, prioritizing findings and suggesting concrete actions without exposing raw packets."
        : "Traduce las señales agregadas y alertas deterministas en un diagnóstico claro para el operador, priorizando hallazgos y sugiriendo acciones concretas sin exponer paquetes crudos.",
      visualization: isEn
        ? "Presents a global risk badge, a narrative summary of the period, findings tagged by category (ports, alerts, traffic), a block of actionable recommendations and traceability of the model and fact hash."
        : "Presenta un badge de riesgo global, un resumen narrativo del período, hallazgos etiquetados por categoría (puertos, alertas, tráfico), un bloque de recomendaciones accionables y trazabilidad del modelo y hash de hechos.",
      highlights: isEn ? ["RAG copilot", "Prioritized findings", "Actionable recommendations"] : ["Copiloto RAG", "Hallazgos priorizados", "Recomendaciones accionables"],
    },
    {
      id: "traffic-dynamics",
      title: isEn ? "Temporal traffic dynamics" : "Dinámica de Tráfico Temporal",
      subtitle: isEn ? "Interactive multi-view time series" : "Serie temporal interactiva multi-vista",
      image: "/images/dashboard/traffic-dynamics.jpg",
      imageAlt: isEn
        ? "Capture of the Traffic Dynamics chart with Bytes In and Bytes Out curves and view selector"
        : "Captura del gráfico Dinámica de Tráfico con curvas de Bytes In y Bytes Out y selector de vistas",
      icon: LineChart,
      accent: "text-cyan-400",
      border: "border-cyan-500/25",
      bg: "bg-cyan-500/5",
      purpose: isEn
        ? "Lets you detect anomalous spikes, connectivity drops or exfiltration patterns by comparing inbound versus outbound flow in real time."
        : "Permite detectar picos anómalos, caídas de conectividad o patrones de exfiltración comparando el flujo entrante contra el saliente en tiempo real.",
      visualization: isEn
        ? "Continuous dual-area chart (Bytes In in cyan vs. Bytes Out in violet) with live refresh every 5s, a bottom time-zoom bar and a selector of visual modes (Line, Flow, Sankey, Map, Radar, Speed and Heat)."
        : "Gráfico de área dual continuo (Bytes In en cian vs. Bytes Out en violeta) con refresco en vivo cada 5 s, barra inferior de zoom temporal y selector de modos visuales (Línea, Flujo, Sankey, Mapa, Radar, Velocidad y Calor).",
      highlights: isEn ? ["Bytes in vs out", "7 visual modes", "Live time zoom"] : ["Bytes In vs Out", "7 modos visuales", "Zoom temporal en vivo"],
    },
    {
      id: "host-investigation",
      title: isEn ? "Host investigation" : "Investigación por Host",
      subtitle: isEn ? "Granular analysis per endpoint without individual flows" : "Análisis granular por endpoint sin flujos individuales",
      image: "/images/dashboard/host-investigation.jpg",
      imageAlt: isEn
        ? "Capture of the Host Investigation module with side list, window chart and alert timeline"
        : "Captura del módulo Investigación por Host con lista lateral, gráfico de ventanas y línea de alertas",
      icon: Search,
      accent: "text-sky-300",
      border: "border-sky-400/25",
      bg: "bg-sky-400/5",
      purpose: isEn
        ? "Makes focused diagnosis easier on a specific host (by IP or anonymized host_key) to correlate its traffic behavior with windows that recorded alerts."
        : "Facilita el diagnóstico focalizado sobre un host específico (por IP o host_key anonimizado) para correlacionar su comportamiento de tráfico con ventanas que registraron alertas.",
      visualization: isEn
        ? "Includes search by IP/hash, a side list with volume and risk score per host, a dedicated inbound/outbound time curve and an alert-window timeline highlighting temporal matches with alerts."
        : "Incluye buscador por IP/hash, lista lateral con volumen y score de riesgo por host, curva temporal dedicada de entrada/salida y una línea de tiempo de ventanas que resalta coincidencias temporales con alertas.",
      highlights: isEn ? ["30s aggregates", "Per-host scoring", "Alert timeline"] : ["Agregados de 30 s", "Scoring por host", "Línea temporal de alertas"],
    },
    {
      id: "top-hosts",
      title: isEn ? "Top destinations by traffic" : "Principales Destinos por Tráfico",
      subtitle: isEn ? "Ranking of endpoints with highest consumption" : "Ranking de endpoints con mayor consumo",
      image: "/images/dashboard/top-hosts.png",
      imageAlt: isEn
        ? "Capture of the Top Destinations card showing a Top 6 ranking with flags, IPs and risk"
        : "Captura de la card Principales Destinos mostrando ranking Top 6 con banderas, IPs y riesgo",
      icon: Server,
      accent: "text-indigo-400",
      border: "border-indigo-500/25",
      bg: "bg-indigo-500/5",
      purpose: isEn
        ? "Quickly identifies which destinations concentrate the most bandwidth and what risk level the deterministic engine assigned to them."
        : "Identifica rápidamente qué destinos concentran el mayor ancho de banda y qué nivel de riesgo les asignó el motor determinista.",
      visualization: isEn
        ? "Ordered list with position, flag and country of origin, host identifier, uploaded/downloaded traffic breakdown (↑ / ↓), risk badge (Low, Medium, High), total volume and packet count."
        : "Lista ordenada con posición, bandera y país de origen, identificador del host, desglose de tráfico subido/bajado (↑ / ↓), badge de riesgo (Bajo, Medio, Alto), volumen total y cantidad de paquetes.",
      highlights: isEn ? ["Top destinations", "↑ / ↓ breakdown", "Risk badge"] : ["Top destinos", "Desglose ↑ / ↓", "Badge de riesgo"],
    },
    {
      id: "top-ports",
      title: isEn ? "Ports and protocols" : "Puertos y Protocolos",
      subtitle: isEn ? "Distribution of services and L4 transport layer" : "Distribución de servicios y capa de transporte L4",
      image: "/images/dashboard/top-ports.png",
      imageAlt: isEn
        ? "Capture of the Ports and Protocols card with proportional bars and TCP/UDP distribution"
        : "Captura de la card Puertos y Protocolos con barras proporcionales y distribución TCP/UDP",
      icon: Network,
      accent: "text-purple-300",
      border: "border-purple-400/25",
      bg: "bg-purple-400/5",
      purpose: isEn
        ? "Audits which network services (HTTPS, HTTP, DNS, SSH, NTP, PostgreSQL, MySQL) dominate traffic and detects unexpected port usage."
        : "Audita qué servicios de red (HTTPS, HTTP, DNS, SSH, NTP, PostgreSQL, MySQL) dominan el tráfico y detecta uso inesperado de puertos.",
      visualization: isEn
        ? "Ranking by port and recognized service with protocol label (TCP/UDP), connection count, transferred volume, proportional bars and a bottom consolidated percentage bar of TCP vs. UDP distribution."
        : "Ranking por puerto y servicio reconocido con etiqueta de protocolo (TCP/UDP), número de conexiones, volumen transferido, barras proporcionales y una barra inferior consolidada de distribución porcentual TCP vs. UDP.",
      highlights: isEn ? ["L7 services", "Proportional bars", "TCP / UDP ratio"] : ["Servicios L7", "Barras proporcionales", "Ratio TCP / UDP"],
    },
    {
      id: "geo-risk",
      title: isEn ? "Traffic by country and system risk" : "Tráfico por País y Riesgo del Sistema",
      subtitle: isEn ? "Aggregated geolocation and global posture" : "Geolocalización agregada y postura global",
      image: "/images/dashboard/geo-risk.png",
      imageAlt: isEn
        ? "Capture of the Traffic by Country and System Risk cards with average score 0.37"
        : "Captura de las cards Tráfico por País y Riesgo del Sistema con score promedio 0.37",
      icon: Globe2,
      accent: "text-amber-400",
      border: "border-amber-500/25",
      bg: "bg-amber-500/5",
      purpose: isEn
        ? "Combines geographical visibility of external communications with a consolidated assessment of the risk level of monitored hosts."
        : "Combina la visibilidad geográfica de las comunicaciones externas con una evaluación consolidada del nivel de riesgo de los hosts monitoreados.",
      visualization: isEn
        ? "On the left it shows countries with flag, host count, percentage and volume bar; on the right it displays the global level (Medium), numeric average score, segmented bar and count per risk band."
        : "A la izquierda muestra países con bandera, cantidad de hosts, porcentaje y barra de volumen; a la derecha exhibe el nivel global (Medio), score promedio numérico, barra segmentada y conteo por banda de riesgo.",
      highlights: isEn ? ["Local GeoIP", "Average score", "Risk bands"] : ["GeoIP local", "Score promedio", "Bandas de riesgo"],
    },
    {
      id: "traffic-asn",
      title: isEn ? "Traffic by ASN (autonomous systems)" : "Tráfico por ASN (Sistemas Autónomos)",
      subtitle: isEn ? "Visibility of providers and destination networks" : "Visibilidad de proveedores y redes de destino",
      image: "/images/dashboard/traffic-asn.jpg",
      imageAlt: isEn
        ? "Capture of the Traffic by ASN card showing Cloudflare, Google, Amazon and Microsoft"
        : "Captura de la card Tráfico por ASN mostrando Cloudflare, Google, Amazon y Microsoft",
      icon: Layers,
      accent: "text-cyan-300",
      border: "border-cyan-400/25",
      bg: "bg-cyan-400/5",
      purpose: isEn
        ? "Lets you identify which cloud providers or autonomous networks traffic is directed to (Cloudflare, Google, AWS, Microsoft), useful for detecting atypical destinations or exfiltration to unknown ASNs."
        : "Permite identificar a qué proveedores de nube o redes autónomas se dirige el tráfico (Cloudflare, Google, AWS, Microsoft), útil para detectar destinos atípicos o exfiltración hacia ASNs desconocidos.",
      visualization: isEn
        ? "List of autonomous systems with ASN number and organization, percentage share of total traffic, maximum hosts observed per window, proportional bar and volume in GB/MB."
        : "Listado de sistemas autónomos con número de ASN y organización, porcentaje de participación sobre el tráfico total, máximo de hosts observados por ventana, barra proporcional y volumen en GB/MB.",
      highlights: isEn ? ["Autonomous networks", "Max hosts/window", "Share %"] : ["Redes autónomas", "Máx. hosts/ventana", "Participación %"],
    },
    {
      id: "recent-alerts",
      title: isEn ? "Recent alerts feed" : "Feed de Alertas Recientes",
      subtitle: isEn ? "Deterministic incidents with severity and context" : "Incidentes deterministas con severidad y contexto",
      image: "/images/dashboard/recent-alerts.png",
      imageAlt: isEn
        ? "Capture of the Recent Alerts card with High, Medium, Low and Info severities"
        : "Captura de la card Alertas Recientes con severidades Alta, Media, Baja e Info",
      icon: ShieldAlert,
      accent: "text-red-400",
      border: "border-red-500/25",
      bg: "bg-red-500/5",
      purpose: isEn
        ? "Centralizes the latest anomalous events triggered by the local rule engine to speed up triage without losing traceability."
        : "Centraliza los últimos eventos anómalos disparados por el motor de reglas local para acelerar el triaje sin perder trazabilidad.",
      visualization: isEn
        ? "Chronological list with color-coded severity chip (High, Medium, Low, Info), event title, brief explanation of the triggered rule and relative timestamp."
        : "Lista cronológica con chip de severidad codificado por color (Alta, Media, Baja, Info), título del evento, explicación breve de la regla activada y marca de tiempo relativa.",
      highlights: isEn ? ["Color-coded severity", "Deterministic rules", "Immediate triage"] : ["Severidad codificada", "Reglas deterministas", "Triaje inmediato"],
    },
  ];
}

export default function DashboardSection({ locale = "es" }: { locale?: "es" | "en" }) {
  const isEn = locale === "en";
  const cards = getDashboardCards(locale);
  return (
    <section id="dashboard" className="relative py-24 sm:py-32 border-b border-slate-800/80 bg-slate-950/60 overflow-hidden">
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[500px] bg-sky-500/5 blur-[120px] pointer-events-none rounded-full" />

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/10 px-3.5 py-1 text-xs font-mono uppercase tracking-[0.2em] text-sky-300 mb-4">
            <Layers className="h-3.5 w-3.5" />
            {isEn ? "SOC enterprise ready" : "SOC Enterprise Ready"}
          </div>
          <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-100">
            {isEn ? "A command console " : "Una consola de comando "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 via-cyan-300 to-purple-400">
              {isEn ? "designed for total clarity" : "diseñada para la claridad total"}
            </span>
            .
          </h2>
          <p className="mt-4 text-base sm:text-lg text-slate-400 leading-relaxed">
            {isEn
              ? "No visual noise or overloaded panels. Each card of the SC-Sentinel dashboard answers a concrete operational objective: know what is happening in your infrastructure without sacrificing privacy."
              : "Sin ruido visual ni paneles sobrecargados. Cada card del dashboard de SC-Sentinel responde a un objetivo operacional concreto: saber qué ocurre en tu infraestructura sin sacrificar privacidad."}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-6 py-3 font-display text-sm font-semibold text-slate-950 shadow-[0_0_30px_rgba(56,189,248,0.3)] hover:brightness-110 transition-all"
            >
              {isEn ? "Try the live demo" : "Probar Demo en Vivo"} <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-6 py-3 font-display text-sm font-semibold text-slate-300 hover:border-slate-700 hover:text-white transition-all"
            >
              <Lock className="h-4 w-4 text-slate-400" /> {isEn ? "Administrative access" : "Acceso Administrativo"}
            </Link>
          </div>
        </div>

        <div className="mb-24">
          <DashboardPreview />
        </div>

        <div className="mt-16">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10 pb-4 border-b border-slate-800/80">
            <div>
              <span className="font-mono text-xs text-sky-400 uppercase tracking-widest">
                {isEn ? "Real dashboard captures (guest mode)" : "Capturas reales del Dashboard (Modo Visitante)"}
              </span>
              <h3 className="font-display text-2xl sm:text-3xl font-bold text-slate-100 mt-1">
                {isEn ? "Anatomy of each card and its visualizations" : "Anatomía de cada Card y sus Visualizaciones"}
              </h3>
            </div>
            <span className="inline-flex items-center gap-2 font-mono text-xs text-slate-400 bg-slate-900/80 border border-slate-800 px-3 py-1.5 rounded-full">
              <Eye className="h-3.5 w-3.5 text-sky-400" />
              {isEn ? "10 documented views" : "10 Vistas Documentadas"}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {cards.map((card) => {
              const Icon = card.icon;
              return (
                <article
                  key={card.id}
                  className={`sc-card-glow group flex flex-col rounded-2xl border ${card.border} ${card.bg} overflow-hidden backdrop-blur-sm transition-all duration-300 hover:border-sky-400/40`}
                >
                  <div className="flex items-center justify-between gap-3 px-6 pt-6 pb-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`p-2.5 rounded-xl border border-slate-800 bg-slate-950/80 shrink-0 ${card.accent}`}>
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-display text-lg font-bold text-slate-100 group-hover:text-sky-300 transition-colors truncate">
                          {card.title}
                        </h4>
                        <p className="font-mono text-[11px] text-slate-400 truncate">{card.subtitle}</p>
                      </div>
                    </div>
                  </div>

                  <div className="px-6">
                    <div className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-950 shadow-inner">
                      <img
                        src={card.image}
                        alt={card.imageAlt}
                        loading="lazy"
                        className="w-full h-auto object-cover object-top transition-transform duration-500 group-hover:scale-[1.01]"
                      />
                    </div>
                  </div>

                  <div className="p-6 space-y-4 flex-1 flex flex-col justify-between">
                    <div className="space-y-3">
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-sky-400 font-semibold mb-1">
                          {isEn ? "What it is used for" : "Para qué se utiliza"}
                        </p>
                        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                          {card.purpose}
                        </p>
                      </div>

                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-purple-400 font-semibold mb-1">
                          {isEn ? "What the visualizations show" : "Qué muestran las visualizaciones"}
                        </p>
                        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                          {card.visualization}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-800/80">
                      {card.highlights.map((item) => (
                        <span
                          key={item}
                          className="rounded-full border border-slate-800 bg-slate-950/70 px-2.5 py-0.5 font-mono text-[10px] text-slate-300"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
