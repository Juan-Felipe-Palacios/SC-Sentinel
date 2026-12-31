// SC-Sentinel — Features (English)
// Copyright (c) 2026 Strategic Connex. All rights reserved.
import Link from "next/link";
import ArchitectureDiagram from "@/components/marketing/ArchitectureDiagram";

export const metadata = {
  metadataBase: new URL("https://sc-sentinel.vercel.app"),
  title: "SC-Sentinel — Features | Local deterministic engine",
  description:
    "Local deterministic engine (etherparse, rules and baseline), 30s window aggregation, HMAC anonymization and batched AI with degraded mode. Raw packets, never.",
  alternates: {
    canonical: "https://sc-sentinel.vercel.app/en/funcionalidades",
  },
  openGraph: {
    title: "SC-Sentinel — Features",
    description:
      "Deterministic engine first. Aggregation that sends only signals. AI as help, never as judge.",
    url: "https://sc-sentinel.vercel.app/en/funcionalidades",
    siteName: "SC-Sentinel",
    locale: "en_US",
    type: "website",
    images: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: "SC-Sentinel — features" }],
  },
};

const deepDives = [
  {
    n: "01",
    kicker: "Local deterministic engine",
    title: "The source of truth is the Rust agent, not the cloud.",
    body: "The agent parses traffic layer by layer with etherparse and evaluates explicit rules: known services, geolocation by country, blacklists and thresholds. Every alert can explain exactly why it fired, with the data behind it.",
    bullets: [
      "L2/L3/L4 parsing with etherparse (0.20)",
      "Thousands of recognized services and country geo",
      "Configurable blacklists and thresholds",
      "Per-device baseline to detect deviations",
      "Reproducible: same inputs, same decision, always explainable",
    ],
  },
  {
    n: "02",
    kicker: "Smart aggregation",
    title: "30-second windows. Signals, never packets.",
    body: "The engine summarizes which hosts, ports and countries dominate traffic in short windows. Counters and hashes travel to the cloud: top hosts, peaks and alerts. Raw packets and individual flows never leave the device.",
    bullets: [
      "30s windows with top hosts, ports and countries",
      "Up to 10 windows per sync batch",
      "Thresholds and peaks detected by the local engine",
      "Only counts and hashes are sent",
      "Local spool: if the connection drops, data waits",
    ],
  },
  {
    n: "03",
    kicker: "Privacy by design",
    title: "Zero Raw Data to Cloud, not a slogan: a contract.",
    body: "With anonymization enabled, host and IP identifiers are replaced by keys derived with HMAC. The key never leaves the device; the cloud receives hashes and counts it cannot reverse or correlate with your real infrastructure.",
    bullets: [
      "anonymize_hosts: HMAC-SHA-256 over each identifier",
      "The derivation key lives only on your device",
      "The cloud sees keys and volumes, never addresses",
      "No raw packets, no individual flows, no payloads",
    ],
  },
  {
    n: "04",
    kicker: "Complementary AI",
    title: "Batched enrichment. Never the decision engine.",
    body: "AI analyzes trends over already aggregated facts, at most once every 30 minutes. It suggests steps and summarizes patterns; it does not block, decide or see raw packets. If the service is unavailable, the system degrades gracefully: the deterministic engine stays active and alerts keep working.",
    bullets: [
      "Up to 1 AI analysis every 30 minutes",
      "Input: aggregated facts from the engine, never packets",
      "Degraded mode: without AI, rules and alerts still run",
      "AI enriches; the deterministic engine decides",
    ],
  },
  {
    n: "05",
    kicker: "Passive NetFlow / IPFIX collector",
    title: "It also observes what does not pass through your PC.",
    body: "The agent includes a passive collector for NetFlow v5/v9 and IPFIX: it receives flows exported by routers and switches, normalizes them and aggregates them in the same deterministic windows. Collector metrics are visible in the dashboard to monitor loss and templates.",
    bullets: [
      "NetFlow v5, v9 and IPFIX supported",
      "Normalization into the same 30s windows",
      "Metrics for received packets, drops and parse errors",
      "Cached templates and normalized flows visible in agent_health",
    ],
  },
  {
    n: "06",
    kicker: "RAG chatbot",
    title: "Query your network status in natural language.",
    body: "A RAG assistant answers over your aggregated data with SSE streaming and history. It only accesses aggregated signals and anonymized hashes; never raw packets. It works for administrators and demo visitors in read-only mode.",
    bullets: [
      "SSE streaming with progressive responses",
      "Persisted conversation history",
      "Context only over aggregated signals",
      "Graceful degradation if the service is unavailable",
    ],
  },
  {
    n: "07",
    kicker: "Exports and Trust Pages",
    title: "Auditable, shareable data under control.",
    body: "Export datasets to CSV or XLSX with streaming and an audit of who downloaded what. Trust Pages allow sharing public summaries by token, with rotation, revocation and access logging.",
    bullets: [
      "CSV/XLSX export with streaming for large datasets",
      "Download audit by user and period",
      "Trust Pages by token with expiration",
      "Rotation, revocation and access log",
    ],
  },
  {
    n: "08",
    kicker: "Evals and agent health",
    title: "Observability of the system that protects you.",
    body: "The dashboard includes AI Evals metrics (cost, latency and success rate per model) and local agent health (capture, spool, queue and collector metrics). This lets you verify that the engine and AI work as expected.",
    bullets: [
      "Cost, p50/p95 latency and success rate per model",
      "Security alerts via webhook from the cloud",
      "Capture, spool and agent queue status",
      "NetFlow/IPFIX collector metrics",
      "Scheduled data cleanup by retention",
    ],
  },
  {
    n: "09",
    kicker: "Windows service",
    title: "Install once. The agent comes back on its own.",
    body: "SC-Sentinel-Agent runs as a Windows service with auto-start, recovery on crash and drain on stop: the in-flight window is persisted before the process stops. The package includes installer, uninstaller and SHA256 verification.",
    bullets: [
      "Auto-start and recovery at 5/10/30s with daily reset",
      "Stop with window drain, sync and spool flush",
      "File log in ProgramData, no tokens or payloads",
      "Idempotent install and clean uninstall",
      "Upgrade and rollback with spool preserved",
    ],
  },
  {
    n: "10",
    kicker: "GeoLite2 Country + ASN",
    title: "Local geolocation, updatable without recompiling.",
    body: "The agent resolves GeoLite2 databases at runtime. Country feeds countries; ASN adds the dominant autonomous systems in top_asns. If a database is missing, the agent keeps running and reports it in /status.",
    bullets: [
      "Country and ASN databases packaged in geolite2/",
      "SC_GEOIP_DB to point to another copy",
      "top_asns and geo_asn_loaded/geo_country_loaded flags",
      "No online queries: the database is read on the local node",
      "GeoLite2 EULA license and MaxMind attribution",
    ],
  },
  {
    n: "11",
    kicker: "Optional desktop GUI",
    title: "Agent status without opening a console.",
    body: "sc-gui is a separate consumer of the engine. It shows status, statistics, enrollment and settings from a window with a tray, and queries /status over loopback. If the GUI closes, the service keeps capturing.",
    bullets: [
      "Status, Stats, Enroll and Settings views",
      "Uptime, interface and sync status",
      "Guided enrollment and service actions",
      "/status consumption over loopback",
      "Not a dependency of the agent or the dashboard",
    ],
  },
  {
    n: "12",
    kicker: "Managed blacklist",
    title: "The blacklist stops being a local file: it is managed from the panel.",
    body: "The operator creates, edits and deletes blacklist entries from the dashboard. The agent downloads them over HTTPS with an atomic cache, accepts IPs and CIDR, supports an IP allowlist and reports its matches in the panel. Rules automatically prune entries older than 90 days.",
    bullets: [
      "CRUD of entries from the admin panel",
      "Atomic cache in the agent, download over HTTPS",
      "CIDR and IP allowlist support",
      "Match statistics per entry",
      "Automatic pruning by age (90 days)",
    ],
  },
  {
    n: "13",
    kicker: "Security alerts via webhook",
    title: "Three alerts that do not depend on you opening the panel.",
    body: "From the cloud, security webhooks fire on repeated authentication failures, required re-enrollment and a spool near its limit. The payload is class B (no device id, IP, host or MAC), the URL lives only on the server and is validated against SSRF (HTTPS only, no loopback, private or link-local).",
    bullets: [
      "Events: auth_failure_burst, device_reenrollment_required, spool_overflow",
      "Dedup per event, marked reopened if it recurs",
      "Bounded retries and class B payload",
      "Webhook URL only from the server, no redirects",
    ],
  },
  {
    n: "14",
    kicker: "One-step Linux installer",
    title: "One command leaves the collector or passive sensor ready.",
    body: "install-agent-linux.sh creates the user, directories, config, token with mode 0600, the systemd service and starts the agent. Collector or passive sensor mode, with --dry-run and without overwriting existing config or token.",
    bullets: [
      "Collector or passive sensor mode (--sensor)",
      "--dry-run to verify before applying",
      "Does not overwrite existing config.toml or token",
      "systemd service with auto-start",
      "Included in the linux-x64 and linux-x64-sensor packages",
    ],
  },
  {
    n: "15",
    kicker: "Manual sync and lag threshold",
    title: "Trigger a sync when you need it and know if it lagged.",
    body: "POST /sync-now on the loopback endpoint triggers an immediate sync (optional token with SC_STATUS_TOKEN). The \"sync lagged\" threshold is derived from the interval published in /status, with a 5 min floor and a 24 h ceiling.",
    bullets: [
      "POST /sync-now on loopback",
      "Optional token with SC_STATUS_TOKEN",
      "Lag threshold derived from the real interval",
      "5 min floor, 24 h ceiling",
    ],
  },
  {
    n: "16",
    kicker: "OT active in the dashboard",
    title: "OT assets are seen in the panel, not only in the agent.",
    body: "The dashboard includes an \"OT Assets\" tab in Connections, OT ports (102, 502, 20000, 2404) with a badge in the connection matrix, and an observed OT map with its edges. The public demo shows a synthetic Modbus flow with the corresponding notices.",
    bullets: [
      "\"OT Assets\" tab in Connections",
      "OT ports with badge in the connection matrix",
      "Observed OT map with its edges",
      "Synthetic Modbus demo with 4 TEST-NET hosts",
      "OT indicators in agent_health (migration 0021)",
    ],
  },
  {
    n: "17",
    kicker: "Batched ingest",
    title: "Up to 10 windows per request, with a result per window.",
    body: "The agent sends up to 10 windows per ingest request. Each valid window is persisted in its own transaction and rejected ones go to dead-letter with their reason. AI analysis fires when the batch finishes; the external cron remains as a fallback.",
    bullets: [
      "Up to 10 windows per request",
      "Response {results:[{window_id,status,reason?}]}",
      "Dead-letter for rejected ones",
      "One transaction per valid window",
      "AI analysis triggered with after() when the batch finishes",
    ],
  },
];

const RULES = [
  ["blacklist_hit", "Remote peer in the local blacklist", "Critical"],
  ["port_scan", "≥20 destination ports and ≥20 outbound connections", "Medium–Critical"],
  ["inbound_port_scan", "≥20 local ports touched by a peer", "Medium–Critical"],
  ["dns_tunneling", "≥100 queries, ≥64 KB and ≥100 B average", "High"],
  ["volume_anomaly", "≥100 MB aggregated per peer in the window", "Medium–High"],
  ["capture_error", "Capture enters Error state", "Critical"],
  ["capture_degraded", "Capture enters Degraded state", "High"],
  ["packet_drops", "≥100 drops and ≥5% ratio", "High"],
  ["parse_errors", "≥10 parse errors in the window", "Medium"],
];

const OPERATING_STEPS = [
  ["01", "Install", "Windows service or Linux binary; the package includes SHA256 sums and an install guide."],
  ["02", "Enroll", "The panel delivers device id and token once; the token travels via environment, never via arguments."],
  ["03", "Observe", "PCAP capture, NetFlow/IPFIX collector or both. The engine evaluates rules before persisting the window."],
  ["04", "Update", "Verified binary replacement with rollback and local spool preserved."],
  ["05", "Uninstall", "Clean service removal; data is kept or purged depending on the chosen option."],
];

const cards = [
  {
    title: "Concrete rules, not black boxes",
    body: "Thousands of recognized services, country geo, blacklist and thresholds — all run locally and can explain exactly why they fire.",
  },
  {
    title: "Your real IP never leaves your network",
    body: "Built-in anonymization mode: the cloud sees hashed keys and counts; not packets or individual flows.",
  },
  {
    title: "Every alert brings its facts",
    body: "You will see the data that triggered the alert (volume, queries, peaks) and can mark them as reviewed.",
  },
  {
    title: "AI that helps, not decides",
    body: "AI analysis summarizes trends and suggests steps; it runs in batches and degrades gracefully if unavailable.",
  },
  {
    title: "Your data is not lost",
    body: "If the connection drops, the agent stores everything in a local spool until it reconnects.",
  },
  {
    title: "On Vercel + Neon free",
    body: "Your own dashboard with no servers to maintain: single deploy and near-zero cost.",
  },
];

export default function FuncionalidadesEn() {
  return (
    <>
      <section className="sc-grid-bg border-b sc-hairline">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
            SC-Sentinel · Features
          </p>
          <h1 className="mt-5 max-w-4xl font-display text-4xl font-semibold leading-[1.08] tracking-tight text-sc-text sm:text-5xl">
            The deterministic engine first. AI, after.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-sc-text-muted">
            This is what SC-Sentinel does, how it does it and what it never does. Local engine with explicit
            rules, aggregation in 30-second windows, anonymization by design and AI as batched enrichment.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/en/contacto"
              className="rounded-md bg-sc-accent px-5 py-3 text-sm font-semibold text-sc-bg transition-colors hover:bg-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              Contact
            </Link>
            <Link
              href="/en/security"
              className="rounded-md border sc-hairline bg-sc-panel/60 px-5 py-3 text-sm font-semibold text-sc-text transition-colors hover:border-sc-accent/40 hover:text-sc-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              View security posture
            </Link>
          </div>
        </div>
      </section>

      {deepDives.map((d) => (
        <section
          key={d.n}
          aria-labelledby={`fn-${d.n}`}
          className="border-b sc-hairline odd:bg-sc-panel/40"
        >
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 sm:px-6 md:grid-cols-12 md:py-16">
            <div className="md:col-span-5">
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
                {d.n} · {d.kicker}
              </p>
              <h2
                id={`fn-${d.n}`}
                className="mt-4 font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
              >
                {d.title}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-sc-text-muted">{d.body}</p>
            </div>
            <ul className="flex flex-col justify-center gap-3 md:col-span-7">
              {d.bullets.map((b) => (
                <li
                  key={b}
                  className="flex items-start gap-3 rounded-lg border sc-hairline bg-sc-bg/50 px-4 py-3 text-sm leading-relaxed text-sc-text-muted"
                >
                  <span aria-hidden="true" className="mt-0.5 font-mono text-sc-accent">
                    →
                  </span>
                  {b}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ))}

      <section aria-labelledby="fn-reglas" className="border-b sc-hairline bg-sc-panel/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">Deterministic engine</p>
          <h2 id="fn-reglas" className="mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl">
            Nine v1 rules, with readable thresholds.
          </h2>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-sc-text-muted">
            Rules are evaluated before the window is persisted. AI never creates a primary alert; it only interprets what the engine already flagged.
          </p>
          <div className="mt-8 overflow-x-auto">
            <table className="w-full text-sm leading-relaxed text-sc-text-muted">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-[0.18em] text-sc-text-muted">
                  <th className="border-b sc-hairline pb-2 font-mono font-medium">rule_id</th>
                  <th className="border-b sc-hairline pb-2 font-mono font-medium">Condition</th>
                  <th className="border-b sc-hairline pb-2 font-mono font-medium">Severity</th>
                </tr>
              </thead>
              <tbody>
                {RULES.map(([id, condition, severity]) => (
                  <tr key={id}>
                    <td className="border-b sc-hairline py-2 pr-4 font-mono text-xs text-sc-accent">{id}</td>
                    <td className="border-b sc-hairline py-2 pr-4">{condition}</td>
                    <td className="border-b sc-hairline py-2">{severity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section aria-labelledby="fn-ciclo" className="border-b sc-hairline">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">Operational cycle</p>
          <h2 id="fn-ciclo" className="mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl">
            From install to removal, with no hidden steps.
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {OPERATING_STEPS.map(([n, title, body]) => (
              <article key={n} className="rounded-lg border sc-hairline bg-sc-bg/50 p-5">
                <span className="font-mono text-xs text-sc-accent">{n}</span>
                <h3 className="mt-2 font-display text-lg font-semibold tracking-tight text-sc-text">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-sc-text-muted">{body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="fn-pipeline" className="border-b sc-hairline">
        <div className="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">How data travels</p>
          <h2
            id="fn-pipeline"
            className="mx-auto mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
          >
            Local device → deterministic engine → signals → dashboard. Nothing more.
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-sc-text-muted">
            Traffic is observed and interpreted where it lives. The cloud never sees the traffic; it only sees what the
            engine decides to share: aggregated facts.
          </p>
          <div className="mt-10">
            <ArchitectureDiagram locale="en" />
          </div>
        </div>
      </section>

      <section aria-labelledby="fn-esencial" className="border-b sc-hairline bg-sc-panel/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">Essentials</p>
          <h2
            id="fn-esencial"
            className="mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
          >
            Six capabilities, one rule.
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((f) => (
              <article
                key={f.title}
                className="rounded-lg border sc-hairline bg-sc-bg/50 p-6 transition-colors hover:border-sc-accent/30"
              >
                <h3 className="font-display text-lg font-semibold tracking-tight text-sc-text">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-sc-text-muted">{f.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="fn-cta">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="rounded-xl border sc-hairline bg-sc-panel/70 px-6 py-12 text-center sm:px-12">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">Key message</p>
            <h2
              id="fn-cta"
              className="mx-auto mt-4 max-w-2xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
            >
              Network monitoring with a local deterministic engine. The cloud receives aggregated signals, not raw packets.
            </h2>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/en/contacto"
                className="rounded-md bg-sc-accent px-6 py-3 text-sm font-semibold text-sc-bg transition-colors hover:bg-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
              >
                Contact
              </Link>
              <Link
                href="/en/security"
                className="rounded-md border sc-hairline px-6 py-3 text-sm font-semibold text-sc-text transition-colors hover:text-sc-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
              >
                View security posture
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
