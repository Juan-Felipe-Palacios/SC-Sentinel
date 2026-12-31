// SC-Sentinel — Security (English)
// Copyright (c) 2026 Strategic Connex. All rights reserved.
import Link from "next/link";

export const metadata = {
  metadataBase: new URL("https://sc-sentinel.vercel.app"),
  title: "SC-Sentinel — Security | Verifiable posture",
  description:
    "HMAC-SHA-256 for identifiers, device tokens stored as SHA-256 hash, signed session, secrets only on the server, strict retention with daily cleanup and zero raw packets in the cloud.",
  alternates: {
    canonical: "https://sc-sentinel.vercel.app/en/security",
  },
  openGraph: {
    title: "SC-Sentinel — Security",
    description:
      "Security starts with ours. Active measures, explicit limits and full transparency.",
    url: "https://sc-sentinel.vercel.app/en/security",
    siteName: "SC-Sentinel",
    locale: "en_US",
    type: "website",
    images: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: "SC-Sentinel — security" }],
  },
};

const medidas = [
  {
    kicker: "Anonymization",
    title: "Optional anonymization with HMAC-SHA-256",
    body: "By default the panel shows the host IP so you can identify it (the name is resolved by reverse DNS on the server). If you enable anonymize_hosts=true, identifiers are replaced by HMAC-SHA-256 keys derived on your device and the cloud only sees keys and counts, not addresses.",
  },
  {
    kicker: "Devices",
    title: "One-time tokens, stored as hash",
    body: "The agent token is shown once at enrollment and only its SHA-256 hash remains in the database. It can be rotated at any time, without touching the rest of the panel.",
  },
  {
    kicker: "Sessions",
    title: "A single signed cookie protects the panel",
    body: "The dashboard lives behind an httpOnly signed cookie (HS256). Without a valid session there is no read or write access to the panel; there are no alternative routes.",
  },
  {
    kicker: "Infrastructure",
    title: "Secrets, server-side only",
    body: "Credentials (GEMINI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY, CRON_SECRET and the session key) live in server environment variables. The browser never receives or knows them.",
  },
  {
    kicker: "Retention",
    title: "Daily cleanup, written policy",
    body: "Each table has its policy (7, 15 or 30 days depending on the data) and a daily job at 03:00 UTC applies it. Neither device data nor configurations are deleted by cleanup.",
  },
  {
    kicker: "Observability",
    title: "Logs without packets or secrets",
    body: "Structured events record operation type, result and counts. They never include packets, payloads, secrets or unanonymized addresses.",
  },
  {
    kicker: "Geolocation",
    title: "GeoLite2 is queried on the device",
    body: "The Country and ASN databases are read locally; there are no IP lookups to MaxMind or any external service. If a database is missing, the agent keeps operating and reports it in /status.",
  },
  {
    kicker: "Windows service",
    title: "Bounded permissions and token outside argv",
    body: "The service runs under its own account, configuration and spool are under restrictive ACLs, and the ingest token travels through the service environment, not process arguments.",
  },
  {
    kicker: "Delivery chain",
    title: "Verifiable artifacts with SHA256",
    body: "The package includes SHA256SUMS.txt and the installer verifies the hash before replacing the binary. GUI and service are installed separately, with no residue on uninstall.",
  },
  {
    kicker: "Public demo",
    title: "Read-only and expiring",
    body: "The guest session lasts one hour, shows aggregated data from a demonstration device and blocks configuration, tokens and write actions.",
  },
];

const medidasExtra = [
  {
    kicker: "Alerts",
    title: "Security alerts via webhook from the cloud",
    body: "Three events (repeated authentication failures, required re-enrollment and a spool near its limit) fire webhooks with a class B payload. The URL lives only on the server, is validated against SSRF (HTTPS only, no loopback, private or link-local) and does not allow redirects to disallowed destinations.",
  },
  {
    kicker: "Blacklist",
    title: "Managed blacklist with automatic pruning",
    body: "Blacklist entries are managed from the panel with an atomic cache in the agent, CIDR support and an IP allowlist. Rules older than 90 days are pruned automatically.",
  },
  {
    kicker: "Ingest",
    title: "Batched ingest with dead-letter",
    body: "Up to 10 windows per request, each in its own transaction. Rejected ones go to dead-letter with their reason, and AI analysis fires when the batch finishes.",
  },
  {
    kicker: "Sync",
    title: "Manual sync and lag threshold",
    body: "POST /sync-now on loopback triggers an immediate sync. The \"sync lagged\" threshold is derived from the real interval, with a 5 min floor and a 24 h ceiling.",
  },
];

const noHacemos = [
  {
    title: "We do not receive raw packets",
    body: "They never travel to the cloud. Only aggregated facts reach the panel: counts, hashed keys and alerts.",
  },
  {
    title: "We do not inspect payloads",
    body: "The agent computes lengths and header metadata; packet contents are never read or stored.",
  },
  {
    title: "We do not sell or share your data",
    body: "The metrics are yours. There are no third parties, data brokers or advertising built on your traffic.",
  },
  {
    title: "AI does not decide",
    body: "AI summarizes and suggests. The deterministic engine decides; if AI is unavailable, the system stays complete in deterministic mode.",
  },
];

export default function SecurityEn() {
  return (
    <>
      <section className="sc-grid-bg border-b sc-hairline">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
            SC-Sentinel · Security
          </p>
          <h1 className="mt-5 max-w-4xl font-display text-4xl font-semibold leading-[1.08] tracking-tight text-sc-text sm:text-5xl">
            Security starts with ours.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-sc-text-muted">
            First the measures that protect your flow between the network and the panel. Then the limits we set for
            ourselves, in writing. No absolute promises: verifiable rules and a team that responds.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/en/contacto"
              className="rounded-md bg-sc-accent px-5 py-3 text-sm font-semibold text-sc-bg transition-colors hover:bg-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              Contact
            </Link>
            <Link
              href="/en/funcionalidades"
              className="rounded-md border sc-hairline bg-sc-panel/60 px-5 py-3 text-sm font-semibold text-sc-text transition-colors hover:border-sc-accent/40 hover:text-sc-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              Learn about features
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="sec-medidas" className="border-b sc-hairline bg-sc-panel/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
            Active measures
          </p>
          <h2
            id="sec-medidas"
            className="mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
          >
            What is active today, with no optional small print.
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[...medidas, ...medidasExtra].map((m) => (
              <article
                key={m.title}
                className="rounded-lg border sc-hairline bg-sc-bg/50 p-6 transition-colors hover:border-sc-accent/30"
              >
                <p className="font-mono text-[10px] font-medium uppercase tracking-[0.22em] text-sc-accent">
                  {m.kicker}
                </p>
                <h3 className="mt-3 font-display text-lg font-semibold leading-snug tracking-tight text-sc-text">
                  {m.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-sc-text-muted">{m.body}</p>
              </article>
            ))}
          </div>
          <p className="mt-6 max-w-3xl text-sm leading-relaxed text-sc-text-muted">
            The local spool retains data when the connection drops and sends it on reconnect. Its confidentiality
            depends on the operating system permissions of the machine where the agent runs: on Windows the service
            runs under its own account; on Linux, protect the install directory like any other secret.
          </p>
        </div>
      </section>

      <section aria-labelledby="sec-nolimites" className="border-b sc-hairline">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
            Explicit limits
          </p>
          <h2
            id="sec-nolimites"
            className="mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
          >
            What we do not do, in writing.
          </h2>
          <ul className="mt-10 grid gap-4 md:grid-cols-2">
            {noHacemos.map((n) => (
              <li
                key={n.title}
                className="flex items-start gap-4 rounded-lg border sc-hairline bg-sc-bg/50 p-6"
              >
                <span
                  aria-hidden="true"
                  className="mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-sc-risk-critical/40 font-mono text-xs text-sc-risk-critical"
                >
                  ×
                </span>
                <span>
                  <h3 className="font-display text-base font-semibold leading-snug text-sc-text">
                    {n.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-sc-text-muted">{n.body}</p>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="sec-transparencia" className="border-b sc-hairline bg-sc-panel/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
            Transparency
          </p>
          <h2
            id="sec-transparencia"
            className="mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
          >
            What we incorporate, we publish.
          </h2>
          <div className="mt-8 grid gap-4 md:grid-cols-2">
            <article className="rounded-lg border sc-hairline bg-sc-bg/50 p-6">
              <h3 className="font-display text-lg font-semibold tracking-tight text-sc-text">
                Third-party notices
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-sc-text-muted">
                The incorporated components (MaxMind GeoLite2, crates and npm packages) are listed with their
                license and corresponding obligation.
              </p>
              <Link
                href="/legal/third-party-notices"
                className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-sc-accent transition-colors hover:text-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
              >
                View third-party notices →
              </Link>
            </article>
            <article className="rounded-lg border sc-hairline bg-sc-bg/50 p-6">
              <h3 className="font-display text-lg font-semibold tracking-tight text-sc-text">
                Privacy policy
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-sc-text-muted">
                What data is collected, the role of anonymization and how retention is applied, in plain language.
              </p>
              <Link
                href="/legal/privacy"
                className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-sc-accent transition-colors hover:text-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
              >
                Read the privacy policy →
              </Link>
            </article>
          </div>
          <p className="mt-8 max-w-3xl text-sm leading-relaxed text-sc-text-muted">
            Found a security issue? Report it through{" "}
            <Link
              href="/en/contacto"
              className="font-semibold text-sc-accent transition-colors hover:text-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              contact
            </Link>
            . We respond within ≤ 1 business day and coordinate responsible disclosure.
          </p>
        </div>
      </section>

      <section aria-labelledby="sec-cta">
        <div className="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6">
          <h2
            id="sec-cta"
            className="mx-auto max-w-2xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
          >
            Technical questions about the posture?
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-sc-text-muted">
            The team answers with the details you need: anonymization scope, retention policies and deployment in your
            environment.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/en/contacto"
              className="rounded-md bg-sc-accent px-5 py-3 text-sm font-semibold text-sc-bg transition-colors hover:bg-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              Contact
            </Link>
            <Link
              href="/en/funcionalidades"
              className="rounded-md border sc-hairline bg-sc-panel/60 px-5 py-3 text-sm font-semibold text-sc-text transition-colors hover:border-sc-accent/40 hover:text-sc-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              View features
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
