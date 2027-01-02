// SC-Sentinel — Public home: Next-Gen landing page (M3/M4 Master Edition)
// Copyright (c) 2026 Strategic Connex. All rights reserved.
import Link from "next/link";
import {
  ShieldCheck,
  Zap,
  Lock,
  Cpu,
  ArrowRight,
  ChevronRight,
  Terminal,
  Activity,
  Layers,
  CheckCircle2,
  Database,
  Server,
  Network,
  Globe2,
  LayoutDashboard,
  Download,
} from "lucide-react";
import ArchitectureDiagram from "@/components/marketing/ArchitectureDiagram";
import DashboardSection from "@/components/marketing/DashboardSection";
import AIBenefitsSection from "@/components/marketing/AIBenefitsSection";
import OtSecuritySection from "@/components/marketing/OtSecuritySection";
import { ChatWidget } from "@/components/chat/ChatWidget";
import { PRODUCT, PRODUCT_VERSION_LABEL, PRODUCT_DOWNLOADS } from "@/lib/product-facts";

export const metadata = {
  metadataBase: new URL("https://sc-sentinel.vercel.app"),
  title: "SC-Sentinel — Deterministic Network Anomaly Detection and AI",
  description:
    "Network monitoring with a local deterministic Rust engine, PCAP capture and a NetFlow/IPFIX collector. Aggregated signals reach your dashboard; your raw packets never leave your network.",
  alternates: {
    canonical: "https://sc-sentinel.vercel.app/en",
  },
  openGraph: {
    title: "SC-Sentinel — Private Network Observability and AI",
    description:
      "Local Rust engine plus aggregated signals to the cloud. AI diagnosis without leaking raw packets.",
    url: "https://sc-sentinel.vercel.app/en",
    siteName: "SC-Sentinel",
    locale: "en_US",
    type: "website",
    images: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: "SC-Sentinel — Anomaly Shield" }],
  },
};

const FEATURE_GRID = [
  {
    icon: Terminal,
    title: "Local deterministic engine",
    badge: "9 rules v1",
    color: "text-sky-400",
    border: "border-sky-500/20",
    bg: "bg-sky-500/5",
    body: "Explicit rules for blacklist, port scans, DNS anomalies, volume and link health. Every alert can explain which threshold was exceeded and with which facts.",
  },
  {
    icon: Lock,
    title: "Optional HMAC-SHA-256 anonymization",
    badge: "Configurable",
    color: "text-emerald-400",
    border: "border-emerald-500/20",
    bg: "bg-emerald-500/5",
    body: "With anonymize_hosts enabled, identifiers are derived locally with HMAC-SHA-256. The key lives on your device; the cloud receives host marks and counts.",
  },
  {
    icon: ShieldCheck,
    title: "Alerts with structured evidence",
    badge: "Explainable",
    color: "text-red-400",
    border: "border-red-500/20",
    bg: "bg-red-500/5",
    body: "Each incident includes rule, severity, window, hosts and metrics that triggered detection. It is auditable evidence, not a black box.",
  },
  {
    icon: Cpu,
    title: `${PRODUCT.models.label} as copilot`,
    badge: "With fallback",
    color: "text-purple-400",
    border: "border-purple-500/20",
    bg: "bg-purple-500/5",
    body: "AI interprets aggregated facts and suggests steps; it does not create alerts or decide. If the provider fails, the chain falls back to OpenRouter or Groq and the engine keeps running.",
  },
  {
    icon: Database,
    title: "NetFlow / IPFIX collector",
    badge: "M4 closed",
    color: "text-amber-400",
    border: "border-amber-500/20",
    bg: "bg-amber-500/5",
    body: "Besides PCAP, the agent receives NetFlow v5/v9 and IPFIX from routers and switches, normalizes the flows and adds them to the same 30-second windows.",
  },
  {
    icon: Zap,
    title: "Windows service + optional GUI",
    badge: "M5 closed",
    color: "text-cyan-400",
    border: "border-cyan-500/20",
    bg: "bg-cyan-500/5",
    body: "SC-Sentinel-Agent runs as a service with auto-start, recovery and drain on stop. sc-gui shows status, stats and enrollment from the tray.",
  },
];

const METRICS_STRIP = [
  { value: `${PRODUCT.windowSeconds}s`, label: "Aggregation window", sub: "PCAP + NetFlow/IPFIX" },
  { value: `${PRODUCT.swrSeconds}s`, label: "Dashboard refresh", sub: "SWR over aggregated signals" },
  { value: String(PRODUCT.detectionRules.length), label: "Deterministic rules", sub: "Evaluated before the spool" },
  { value: "2", label: "Observation modes", sub: "Local capture and collector" },
];

const NEWS_STRIP = [
  {
    icon: Activity,
    badge: "0.1.19",
    title: "Agent and GUI auto-update",
    body: "Settings adds “Check for updates”; the agent and sc-gui.exe are replaced with backup and automatic rollback.",
  },
  {
    icon: Zap,
    badge: "0.1.19",
    title: "Lighter GUI",
    body: "The GUI polls status through a single-slot mailbox, redraws only on changes and no longer uses reqwest.",
  },
  {
    icon: ShieldCheck,
    badge: "0.1.19",
    title: "Reliable tray",
    body: "“Exit” hides the icon and ends the process; “Show”, “Enroll…” and double click restore the window.",
  },
  {
    icon: Terminal,
    badge: "0.1.19",
    title: "Own HTTP client",
    body: "The GUI uses an HTTP/1.1 client over TcpStream, http:// only, with a 2 s timeout and size limits.",
  },
];

export default function MarketingHomeEn() {
  return (
    <div className="relative">
      {/* ===================== HERO SECTION ===================== */}
      <section className="relative pt-12 pb-20 sm:pt-20 sm:pb-32 border-b border-slate-800/80 overflow-hidden">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[1000px] h-[550px] bg-[radial-gradient(ellipse_50%_50%_at_50%_0%,rgba(56,189,248,0.18),transparent_80%)] pointer-events-none" />
        <div className="absolute top-1/4 right-10 w-96 h-96 bg-purple-500/10 blur-[130px] pointer-events-none rounded-full" />
        <div className="absolute bottom-10 left-10 w-96 h-96 bg-sky-500/10 blur-[130px] pointer-events-none rounded-full" />

        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-7 space-y-6 text-center lg:text-left">
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/10 px-3.5 py-1 text-xs font-mono text-sky-300 backdrop-blur-md">
                <span className="sc-pulse-dot h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-semibold uppercase tracking-wider">SC-Sentinel {PRODUCT_VERSION_LABEL}</span>
                <span className="text-slate-500">|</span>
                <span>Strategic Connex Anomaly Shield</span>
              </div>

              <h1 className="font-display text-4xl sm:text-6xl lg:text-[68px] font-extrabold tracking-tight text-slate-100 leading-[1.06]">
                See what happens on your network.{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 via-cyan-300 to-purple-400">
                  Without handing your raw packets
                </span>{" "}
                to the cloud.
              </h1>

              <p className="max-w-2xl text-base sm:text-lg text-slate-400 leading-relaxed mx-auto lg:mx-0">
                SC-Sentinel inspects traffic locally with a deterministic Rust engine and dispatches only aggregated signals to your dashboard. When an anomaly appears, AI contextualizes it with verifiable facts.
              </p>

              <div className="flex flex-wrap items-center justify-center lg:justify-start gap-4 pt-2">
                <Link
                  href="/demo"
                  className="inline-flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-6 py-3.5 font-display text-sm font-bold text-slate-950 shadow-[0_0_35px_rgba(56,189,248,0.35)] hover:brightness-110 transition-all hover:scale-[1.02]"
                >
                  <Activity className="h-4 w-4" />
                  View the live dashboard demo
                  <ArrowRight className="h-4 w-4" />
                </Link>

                <Link
                  href="/login"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/80 px-6 py-3.5 font-display text-sm font-semibold text-slate-200 hover:border-slate-600 hover:bg-slate-800 transition-all"
                >
                  <Lock className="h-4 w-4 text-slate-400" />
                  Sign in as admin
                </Link>

                <Link
                  href="/en/funcionalidades"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-400 hover:text-sky-300 px-3 py-2 transition-colors"
                >
                  Explore the architecture <ChevronRight className="h-4 w-4" />
                </Link>
              </div>

              <div className="pt-4 flex flex-wrap items-center justify-center lg:justify-start gap-y-2 gap-x-5 text-xs font-mono text-slate-400">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Windows service
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" /> PCAP + NetFlow/IPFIX
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" /> GeoLite2 ASN local
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" /> AI with fallback
                </span>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="relative rounded-2xl border border-slate-800/90 bg-[#070d19]/90 p-4 sm:p-5 shadow-[0_20px_80px_rgba(2,6,23,0.8),0_0_50px_rgba(56,189,248,0.1)] backdrop-blur-xl">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-red-500/80" />
                    <span className="h-3 w-3 rounded-full bg-amber-500/80" />
                    <span className="h-3 w-3 rounded-full bg-emerald-500/80" />
                    <span className="font-mono text-xs text-slate-400 ml-2">sc-agent: telemetry.ipc</span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    CAPTURE ACTIVE
                  </span>
                </div>

                <div className="flex items-center justify-end">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30">
                    Sample data
                  </span>
                </div>
                <div className="space-y-3 font-mono text-xs">
                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/80 border border-slate-800/80">
                    <span className="text-slate-400">Active sources:</span>
                    <span className="text-sky-300 font-semibold">eth0 + NetFlow/IPFIX</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800/60">
                      <div className="text-[10px] text-slate-500 uppercase">Throughput</div>
                      <div className="text-base font-bold text-sky-400 mt-0.5">842.1 Mbps</div>
                      <div className="text-[10px] text-slate-400">0 dropped packets</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800/60">
                      <div className="text-[10px] text-slate-500 uppercase">Spool buffer</div>
                      <div className="text-base font-bold text-emerald-400 mt-0.5">0 Queued</div>
                      <div className="text-[10px] text-slate-400">TLS sync OK</div>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5 text-[11px]">
                    <div className="flex justify-between text-slate-400">
                      <span>Last snapshot:</span>
                      <span className="text-slate-200">2s ago (Window #4812)</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Hosts identified:</span>
                      <span className="text-sky-400 font-semibold">142 (optional HMAC)</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Geo + ASN:</span>
                      <span className="text-slate-200">AR 42% · US 28% · AS15169 12%</span>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5">
                    <Activity className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-amber-300 text-xs">
                        Anomaly detected by the local engine:
                      </div>
                      <div className="text-[11px] text-amber-200/80 mt-0.5">
                        Rule <code className="text-sky-300 bg-slate-950 px-1 py-0.5 rounded">dns_tunneling</code> on <code className="text-sky-300 bg-slate-950 px-1 py-0.5 rounded">h_e1194ac</code>: 100+ queries and 64 KB in the window. Facts ready for the dashboard.
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between font-mono text-[11px] text-slate-400">
                  <span>Edge protection</span>
                  <Link href="/demo" className="text-sky-400 hover:underline flex items-center gap-1">
                    View in the dashboard →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ===================== METRICS STRIP ===================== */}
      <section className="border-b border-slate-800/80 bg-slate-950/60 py-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
            {METRICS_STRIP.map((metric, idx) => (
              <div key={idx} className="space-y-1">
                <div className="font-display text-3xl sm:text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-sky-400 to-cyan-300">
                  {metric.value}
                </div>
                <div className="font-display text-sm font-semibold text-slate-200">
                  {metric.label}
                </div>
                <div className="font-mono text-xs text-slate-500">
                  {metric.sub}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===================== RELEASE 0.1.19 ===================== */}
      <section aria-labelledby="release-019" className="border-b border-slate-800/80 bg-[#080e1b] py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between mb-10">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/10 px-3.5 py-1 text-xs font-mono uppercase tracking-[0.2em] text-sky-300">
                <Zap className="h-3.5 w-3.5" />
                New in {PRODUCT.version}
              </div>
              <h2 id="release-019" className="mt-4 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-100">
                The latest from the agent, without changing the core promise.
              </h2>
            </div>
            <Link
              href={PRODUCT.releaseNotesHref}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-sky-400 hover:text-sky-300 transition-colors"
            >
              View all release notes <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {NEWS_STRIP.map((item) => {
              const Icon = item.icon;
              return (
                <article key={item.title} className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-6">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <div className="p-2.5 rounded-xl border border-sky-500/20 bg-sky-500/5 text-sky-400">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400 bg-slate-950/80 px-2 py-0.5 rounded border border-slate-800">
                      {item.badge}
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-100">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">{item.body}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* ===================== OT SECURITY AND PROTOCOLS ===================== */}
      <OtSecuritySection locale="en" />

      {/* ===================== INTERACTIVE DASHBOARD ===================== */}
      <DashboardSection locale="en" />

      {/* ===================== AI BENEFITS ===================== */}
      <AIBenefitsSection locale="en" />

      {/* ===================== ARCHITECTURE ===================== */}
      <section id="arquitectura" className="relative py-24 sm:py-32 border-b border-slate-800/80 bg-slate-950/80">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/10 px-3.5 py-1 text-xs font-mono uppercase tracking-[0.2em] text-sky-300 mb-4">
              <Layers className="h-3.5 w-3.5" />
              Privacy engineering
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-100">
              Segregated architecture: <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 to-purple-400">Zero-Raw-Packet Cloud</span>.
            </h2>
            <p className="mt-4 text-base sm:text-lg text-slate-400 leading-relaxed">
              Discover step by step what leaves your network, what stays on the device and why the cloud never receives raw packets.
            </p>
          </div>

          <ArchitectureDiagram locale="en" />
        </div>
      </section>

      {/* ===================== FEATURE GRID ===================== */}
      <section className="relative py-24 sm:py-32 border-b border-slate-800/80 bg-[#080e1b]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-100">
              Core capabilities of SC-Sentinel
            </h2>
            <p className="mt-3 text-base text-slate-400">
              Built by and for infrastructure, security and network engineers who demand absolute transparency.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {FEATURE_GRID.map((feature, idx) => {
              const Icon = feature.icon;
              return (
                <div
                  key={idx}
                  className={`rounded-2xl border ${feature.border} ${feature.bg} p-6 sm:p-7 hover:border-sky-400/40 transition-all duration-300 hover:shadow-[0_10px_35px_rgba(2,6,23,0.7)] backdrop-blur-sm`}
                >
                  <div className="flex items-center justify-between mb-4">
                    <div className={`p-2.5 rounded-xl border border-slate-800 bg-slate-950/80 ${feature.color}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400 bg-slate-900/80 px-2 py-0.5 rounded border border-slate-800">
                      {feature.badge}
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-100 mb-2">
                    {feature.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    {feature.body}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ===================== ECOSYSTEM ===================== */}
      <section aria-labelledby="ecosystem" className="border-b border-slate-800/80 bg-slate-950/60 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10 pb-4 border-b border-slate-800/80">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-sky-400">
                Modular architecture · Agent {PRODUCT_VERSION_LABEL}
              </p>
              <h2 id="ecosystem" className="font-display text-2xl sm:text-3xl font-bold text-slate-100 mt-1">
                The whole SC-Sentinel ecosystem in production
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-400">
              12 Rust crates + Next.js 15 + Neon Postgres
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6">
              <p className="font-mono text-[10px] uppercase tracking-widest text-sky-400 mb-2">
                01 · Local agent (Rust 1.75+)
              </p>
              <h3 className="font-display text-lg font-bold text-slate-100 mb-2">
                Capture, collector and detection
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-3">
                Modular workspace of 12 crates (<code className="text-sky-300 font-mono">sc-capture</code>,{" "}
                <code className="text-sky-300 font-mono">sc-collector</code>,{" "}
                <code className="text-sky-300 font-mono">sc-ot</code>,{" "}
                <code className="text-sky-300 font-mono">sc-detect</code>,{" "}
                <code className="text-sky-300 font-mono">sc-aggregate</code>,{" "}
                <code className="text-sky-300 font-mono">sc-sync</code>,{" "}
                <code className="text-sky-300 font-mono">sc-gui</code>) with a native Windows service and an offline-first SQLite spool.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6">
              <p className="font-mono text-[10px] uppercase tracking-widest text-amber-400 mb-2">
                02 · IT + OT security, passive
              </p>
              <h3 className="font-display text-lg font-bold text-slate-100 mb-2">
                NetFlow/IPFIX and OT protocols
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-3">
                Native support for NetFlow v5/v9, IPFIX and passive dissectors for{" "}
                <strong className="text-slate-100">Modbus/TCP, DNP3, IEC-104 and Siemens S7comm</strong>. IT/OT cross rules without exposing Class C data. Optional LAN discovery: passive listening and active ARP only on authorized IT subnets; no active traffic in OT.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6">
              <p className="font-mono text-[10px] uppercase tracking-widest text-purple-400 mb-2">
                03 · Cloud platform and AI
              </p>
              <h3 className="font-display text-lg font-bold text-slate-100 mb-2">
                Dashboard, public demo and copilot
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-3">
                Compressed ingest with rate limit and Zod validation, storage in Neon Postgres, OT network map, CSV/XLSX export and an AI copilot with 24-hour RAG.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ===================== FINAL CTA ===================== */}
      <section className="relative py-24 sm:py-32 overflow-hidden bg-gradient-to-b from-slate-950 to-[#040812]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(56,189,248,0.1),transparent_70%)] pointer-events-none" />

        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 text-center relative z-10">
          <div className="rounded-3xl border border-sky-500/30 bg-slate-900/50 p-8 sm:p-14 shadow-[0_0_80px_rgba(56,189,248,0.15)] backdrop-blur-xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/10 px-3.5 py-1 text-xs font-mono text-sky-300 uppercase tracking-widest mb-6">
              Continuous operation
            </span>

            <h2 className="font-display text-3xl sm:text-5xl font-extrabold text-slate-100 tracking-tight max-w-2xl mx-auto leading-tight">
              Take control of your traffic with visibility that is <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 to-purple-400">secure and AI-powered</span>.
            </h2>

            <p className="mt-4 text-base sm:text-lg text-slate-400 max-w-xl mx-auto leading-relaxed">
              Explore the interactive demo, review the release notes or contact us to coordinate a deployment.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/demo"
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-8 py-4 font-display text-base font-bold text-slate-950 shadow-[0_0_40px_rgba(56,189,248,0.4)] hover:brightness-110 transition-all hover:scale-[1.02]"
              >
                Open the public demo live <ArrowRight className="h-5 w-5" />
              </Link>
              <Link
                href="/en/novedades"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-8 py-4 font-display text-base font-semibold text-slate-200 hover:border-slate-600 hover:bg-slate-700 transition-all"
              >
                View release notes {PRODUCT.version}
              </Link>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <a
                href={PRODUCT_DOWNLOADS.windows}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-6 py-3 font-display text-sm font-semibold text-slate-200 hover:border-sky-400/50 hover:bg-slate-700 transition-all"
                download
              >
                <Download className="h-4 w-4" /> Download the agent (Windows)
              </a>
              <a
                href={PRODUCT_DOWNLOADS.linux}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-6 py-3 font-display text-sm font-semibold text-slate-200 hover:border-sky-400/50 hover:bg-slate-700 transition-all"
                download
              >
                <Download className="h-4 w-4" /> Download the agent (Linux)
              </a>
            </div>

            <p className="mt-4 text-sm text-slate-400">
              Need to coordinate a deployment? <Link href="/en/contacto" className="font-semibold text-sky-400 hover:text-sky-300">Let&apos;s talk on LinkedIn</Link>.
            </p>

            <div className="mt-8 pt-6 border-t border-slate-800/80 flex flex-wrap items-center justify-center gap-6 text-xs font-mono text-slate-400">
              <span>✓ Windows service</span>
              <span>✓ Linux as collector</span>
              <span>✓ Raw packets never in the cloud</span>
            </div>
          </div>
        </div>
      </section>

      <ChatWidget />
    </div>
  );
}
