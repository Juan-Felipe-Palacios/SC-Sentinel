// SC-Sentinel — ArchitectureDiagram: animated SVG data-flow diagram
// Copyright (c) 2026 Strategic Connex. All rights reserved.

export default function ArchitectureDiagram({ locale = "es" }: { locale?: "es" | "en" }) {
  const isEn = locale === "en";
  return (
    <figure className="mx-auto w-full max-w-5xl rounded-2xl border border-slate-800/90 bg-[#070d19]/90 p-6 sm:p-8 shadow-2xl backdrop-blur-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-slate-800/80 font-mono text-xs">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-slate-200 font-semibold uppercase tracking-wider">
            {isEn ? "Secure end-to-end data flow" : "Flujo Seguro de Datos End-to-End"}
          </span>
        </div>
        <div className="text-slate-400">
          {isEn ? "Strict boundary: " : "Frontera Estricta: "}
          <span className="text-sky-400">{isEn ? "Your private network" : "Tu Red Privada"}</span>{" "}
          {isEn ? "vs " : "vs "}
          <span className="text-purple-400">{isEn ? "Serverless cloud" : "Nube Serverless"}</span>
        </div>
      </div>

      <svg
        viewBox="0 0 920 320"
        role="img"
        aria-labelledby="arch-title arch-desc"
        className="h-auto w-full overflow-visible"
      >
        <title id="arch-title">{isEn ? "SC-Sentinel architecture" : "Arquitectura de SC-Sentinel"}</title>
        <desc id="arch-desc">
          {isEn
            ? "The local agent analyzes PCAP traffic or NetFlow/IPFIX flows, applies the deterministic Rust engine, sends only aggregated signals to the cloud and the dashboard interprets them with AI."
            : "El agente local analiza tráfico PCAP o flujos NetFlow/IPFIX, aplica el motor determinista en Rust, envía solo señales agregadas a la nube y el dashboard las interpreta con IA."}
        </desc>

        <defs>
          <marker id="arrow-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="#38bdf8" />
          </marker>
          <marker id="arrow-purple" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="#c084fc" />
          </marker>
          <marker id="arrow-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="#34d399" />
          </marker>

          <linearGradient id="grad-local" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="100%" stopColor="#020617" />
          </linearGradient>
          <linearGradient id="grad-cloud" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1e1b4b" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
        </defs>

        <rect x="10" y="20" width="560" height="280" rx="16" fill="url(#grad-local)" stroke="#1e293b" strokeWidth="1.5" />
        <text x="30" y="48" fill="#38bdf8" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)" letterSpacing="1.5">
          {isEn ? "CLIENT LOCAL ENVIRONMENT (YOUR MACHINE / MIKROTIK ROUTER)" : "ENTORNO LOCAL DEL CLIENTE (TU MÁQUINA / ROUTER MIKROTIK)"}
        </text>

        <g transform="translate(30, 75)">
          <rect width="162" height="135" rx="12" fill="#090f1d" stroke="#38bdf8" strokeWidth="1.5" strokeOpacity="0.4" />
          <circle cx="24" cy="24" r="6" fill="#10b981" />
          <text x="38" y="28" fill="#f8fafc" fontSize="13" fontWeight="700" fontFamily="var(--font-display)">
            {isEn ? "Rust agent" : "Agente Rust"}
          </text>
          <text x="20" y="55" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">• {isEn ? "Promiscuous PCAP" : "PCAP Promiscuo"}</text>
          <text x="20" y="75" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">• NetFlow / IPFIX</text>
          <text x="20" y="95" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">• {isEn ? "Local SQLite spool" : "Spool SQLite local"}</text>
          <rect x="15" y="105" width="132" height="20" rx="4" fill="#10b981" fillOpacity="0.15" />
          <text x="81" y="119" textAnchor="middle" fill="#34d399" fontSize="10" fontWeight="600" fontFamily="var(--font-mono)">
            {isEn ? "Zero raw leak" : "Zero Raw Leak"}
          </text>
        </g>

        <line x1="192" y1="142" x2="225" y2="142" stroke="#38bdf8" strokeWidth="2" strokeDasharray="4 4" className="sc-animate-dash" markerEnd="url(#arrow-sky)" />

        <g transform="translate(230, 75)">
          <rect width="165" height="135" rx="12" fill="#090f1d" stroke="#38bdf8" strokeWidth="1.5" strokeOpacity="0.4" />
          <circle cx="24" cy="24" r="6" fill="#38bdf8" />
          <text x="38" y="28" fill="#f8fafc" fontSize="13" fontWeight="700" fontFamily="var(--font-display)">
            {isEn ? "Deterministic engine" : "Motor Determinista"}
          </text>
          <text x="20" y="55" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">• {isEn ? "30s window" : "Ventana de 30s"}</text>
          <text x="20" y="75" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">• {isEn ? "Heuristic detection" : "Detección heurística"}</text>
          <text x="20" y="95" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">• {isEn ? "Threshold evaluation" : "Evaluación umbrales"}</text>
          <rect x="15" y="105" width="140" height="20" rx="4" fill="#38bdf8" fillOpacity="0.15" />
          <text x="85" y="119" textAnchor="middle" fill="#38bdf8" fontSize="10" fontWeight="600" fontFamily="var(--font-mono)">
            {isEn ? "9 rules v1" : "9 reglas v1"}
          </text>
        </g>

        <line x1="395" y1="142" x2="425" y2="142" stroke="#38bdf8" strokeWidth="2" strokeDasharray="4 4" className="sc-animate-dash" markerEnd="url(#arrow-sky)" />

        <g transform="translate(430, 75)">
          <rect width="125" height="135" rx="12" fill="#090f1d" stroke="#10b981" strokeWidth="1.5" strokeOpacity="0.6" />
          <circle cx="20" cy="24" r="5" fill="#10b981" />
          <text x="32" y="28" fill="#f8fafc" fontSize="12" fontWeight="700" fontFamily="var(--font-display)">
            {isEn ? "Privacy" : "Privacidad"}
          </text>
          <text x="14" y="55" fill="#94a3b8" fontSize="10" fontFamily="var(--font-mono)">• {isEn ? "Optional HMAC" : "HMAC opcional"}</text>
          <text x="14" y="75" fill="#94a3b8" fontSize="10" fontFamily="var(--font-mono)">• {isEn ? "IP grouping" : "Agrupación IP"}</text>
          <text x="14" y="95" fill="#94a3b8" fontSize="10" fontFamily="var(--font-mono)">• {isEn ? "Gzip compression" : "Comprime Gzip"}</text>
          <rect x="10" y="105" width="105" height="20" rx="4" fill="#10b981" fillOpacity="0.2" />
          <text x="62" y="119" textAnchor="middle" fill="#34d399" fontSize="9" fontWeight="700" fontFamily="var(--font-mono)">
            {isEn ? "TLS 1.3 out" : "TLS 1.3 Out"}
          </text>
        </g>

        <line x1="590" y1="20" x2="590" y2="300" stroke="#f43f5e" strokeWidth="2" strokeDasharray="6 6" />
        <rect x="575" y="130" width="30" height="40" rx="6" fill="#020617" stroke="#f43f5e" />
        <text x="590" y="155" textAnchor="middle" fill="#f43f5e" fontSize="14">🔒</text>

        <rect x="610" y="20" width="300" height="280" rx="16" fill="url(#grad-cloud)" stroke="#4338ca" strokeWidth="1.5" />
        <text x="630" y="48" fill="#c084fc" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)" letterSpacing="1.5">
          {isEn ? "CLOUD (VERCEL + NEON)" : "CLOUD NUBE (VERCEL + NEON)"}
        </text>

        <g transform="translate(630, 75)">
          <rect width="135" height="135" rx="12" fill="#090f1d" stroke="#818cf8" strokeWidth="1.5" strokeOpacity="0.5" />
          <text x="16" y="28" fill="#f8fafc" fontSize="12" fontWeight="700" fontFamily="var(--font-display)">
            Next.js App
          </text>
          <text x="14" y="55" fill="#94a3b8" fontSize="9.5" fontFamily="var(--font-mono)">• /api/ingest</text>
          <text x="14" y="75" fill="#94a3b8" fontSize="9.5" fontFamily="var(--font-mono)">• {isEn ? "Rate limit (60/m)" : "Rate Limit (60/m)"}</text>
          <text x="14" y="95" fill="#94a3b8" fontSize="9.5" fontFamily="var(--font-mono)">• Neon DB Postgres</text>
          <rect x="10" y="105" width="115" height="20" rx="4" fill="#818cf8" fillOpacity="0.15" />
          <text x="67" y="119" textAnchor="middle" fill="#a5b4fc" fontSize="9" fontWeight="600" fontFamily="var(--font-mono)">
            {isEn ? "Dashboard SWR" : "Dashboard SWR"}
          </text>
        </g>

        <line x1="765" y1="142" x2="780" y2="142" stroke="#c084fc" strokeWidth="2" strokeDasharray="4 4" className="sc-animate-dash" markerEnd="url(#arrow-purple)" />

        <g transform="translate(785, 75)">
          <rect width="122" height="135" rx="12" fill="#090f1d" stroke="#c084fc" strokeWidth="1.5" />
          <circle cx="20" cy="24" r="5" fill="#c084fc" />
          <text x="32" y="28" fill="#f8fafc" fontSize="11" fontWeight="700" fontFamily="var(--font-display)">
            {isEn ? "Gemini 3.6" : "Gemini 3.6"}
          </text>
          <text x="8" y="55" fill="#94a3b8" fontSize="9.5" fontFamily="var(--font-mono)">• {isEn ? "24h context" : "Contexto 24h"}</text>
          <text x="8" y="75" fill="#94a3b8" fontSize="9.5" fontFamily="var(--font-mono)">• {isEn ? "Interprets facts" : "Interpreta hechos"}</text>
          <text x="8" y="95" fill="#94a3b8" fontSize="9.5" fontFamily="var(--font-mono)">• {isEn ? "Recommends" : "Recomienda"}</text>
          <rect x="8" y="105" width="106" height="20" rx="4" fill="#c084fc" fillOpacity="0.2" />
          <text x="61" y="119" textAnchor="middle" fill="#e9d5ff" fontSize="9" fontWeight="700" fontFamily="var(--font-mono)">
            {isEn ? "SOC copilot" : "Copiloto SOC"}
          </text>
        </g>

        <rect x="30" y="225" width="860" height="62" rx="8" fill="#020617" stroke="#1e293b" />
        <text x="50" y="246" fill="#10b981" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)">
          {isEn ? "✓ WHAT TRAVELS:" : "✓ LO QUE VIAJA:"}
        </text>
        <text x="190" y="246" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
          {isEn ? "Byte counts, countries/ASN and HMAC hashes." : "Conteos de bytes, países/ASN y hashes HMAC."}
        </text>

        <text x="50" y="274" fill="#ef4444" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)">
          {isEn ? "✗ NEVER LEAVES:" : "✗ NUNCA SALE:"}
        </text>
        <text x="190" y="274" fill="#fca5a5" fontSize="11" fontFamily="var(--font-mono)">
          {isEn ? "Raw packets, payloads or real IPs." : "Paquetes crudos, payloads ni IPs reales."}
        </text>
      </svg>
      <figcaption className="mt-4 text-center font-mono text-[11px] text-slate-500 uppercase tracking-widest">
        {isEn ? "Figure 1.0 — Data pipeline: local capture, aggregated signals and cloud analysis" : "Figura 1.0 — Pipeline de datos: captura local, señales agregadas y análisis en la nube"}
      </figcaption>
    </figure>
  );
}
