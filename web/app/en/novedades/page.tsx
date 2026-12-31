// SC-Sentinel — Release notes (English)
// Copyright (c) 2026 Strategic Connex. All rights reserved.
import Link from "next/link";
import { ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import { RELEASES } from "@/lib/releases";
import { PRODUCT, PRODUCT_VERSION_LABEL } from "@/lib/product-facts";

export const metadata = {
  metadataBase: new URL("https://sc-sentinel.vercel.app"),
  title: "SC-Sentinel — Release notes",
  description:
    "Public changes in SC-Sentinel: agent, NetFlow/IPFIX collector, Windows service, GUI, GeoLite2 Country/ASN and dashboard.",
  alternates: {
    canonical: "https://sc-sentinel.vercel.app/en/novedades",
  },
  openGraph: {
    title: "SC-Sentinel — Release notes",
    description:
      "What changed in each SC-Sentinel release, from the 0.1.0 operational base to 0.1.19.",
    url: "https://sc-sentinel.vercel.app/en/novedades",
    siteName: "SC-Sentinel",
    locale: "en_US",
    type: "website",
    images: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: "SC-Sentinel — release notes" }],
  },
};

const GROUP_LABELS: Array<[keyof (typeof RELEASES)[number]["groups"], string]> = [
  ["added", "Added"],
  ["changed", "Changed"],
  ["fixed", "Fixed"],
  ["security", "Security"],
];

export default function NovedadesEn() {
  return (
    <>
      <section className="sc-grid-bg border-b sc-hairline">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
            SC-Sentinel · Release notes
          </p>
          <h1 className="mt-5 max-w-4xl font-display text-4xl font-semibold leading-[1.08] tracking-tight text-sc-text sm:text-5xl">
            What changed, release by release.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-sc-text-muted">
            The product evolves on one rule: the deterministic engine decides on the device and the cloud receives
            aggregated signals. Here are the public changes to the agent, the dashboard and operations.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-sc-accent/30 bg-sc-accent/10 px-3.5 py-1 font-mono text-xs text-sc-accent">
              <Sparkles className="h-3.5 w-3.5" />
              Current version {PRODUCT_VERSION_LABEL}
            </span>
            <span className="font-mono text-xs text-sc-text-muted">Latest entry: {PRODUCT.releaseLabel}</span>
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/en/funcionalidades"
              className="rounded-md bg-sc-accent px-5 py-3 text-sm font-semibold text-sc-bg transition-colors hover:bg-[#7dd3fc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              View features
            </Link>
            <Link
              href="/en/contacto"
              className="rounded-md border sc-hairline bg-sc-panel/60 px-5 py-3 text-sm font-semibold text-sc-text transition-colors hover:border-sc-accent/40 hover:text-sc-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sc-accent"
            >
              Ask about the package
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="novedades-lista" className="border-b sc-hairline bg-sc-panel/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
            Public history
          </p>
          <h2
            id="novedades-lista"
            className="mt-4 max-w-3xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
          >
            From 0.1.0 to 0.1.19, with no roadmap promises.
          </h2>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-sc-text-muted">
            Only implemented capabilities are listed. The Windows and Linux package is delivered from the project&apos;s
            release channel; if you need access, contact us.
          </p>

          <div className="mt-10 space-y-5">
            {RELEASES.map((release) => (
              <article
                key={release.version}
                className="rounded-lg border sc-hairline bg-sc-bg/50 p-6 sm:p-8"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-xl font-semibold tracking-tight text-sc-text">
                        {release.version}
                      </h3>
                      {release.version === PRODUCT.version ? (
                        <span className="rounded-full border border-sc-accent/30 bg-sc-accent/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-sc-accent">
                          Current
                        </span>
                      ) : null}
                      <span className="font-mono text-xs text-sc-text-muted">{release.date}</span>
                    </div>
                    <p className="mt-2 font-display text-lg font-semibold text-sc-text">{release.title}</p>
                  </div>
                  <p className="max-w-xl text-sm leading-relaxed text-sc-text-muted">{release.summary}</p>
                </div>

                <div className="mt-5 flex items-start gap-2 rounded-md border border-sc-accent/20 bg-sc-accent/5 px-4 py-3 text-sm leading-relaxed text-sc-text-muted">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sc-accent" aria-hidden="true" />
                  <span>{release.highlight}</span>
                </div>

                <div className="mt-6 grid gap-6 sm:grid-cols-2">
                  {GROUP_LABELS.map(([key, label]) => {
                    const items = release.groups[key];
                    if (!items || items.length === 0) return null;
                    return (
                      <div key={key}>
                        <h4 className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-sc-accent">
                          {label}
                        </h4>
                        <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-sc-text-muted">
                          {items.map((item) => (
                            <li key={item} className="flex items-start gap-2">
                              <span aria-hidden="true" className="mt-0.5 font-mono text-sc-accent">
                                →
                              </span>
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="novedades-cta">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="rounded-xl border sc-hairline bg-sc-panel/70 px-6 py-12 text-center sm:px-12">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
              Next step
            </p>
            <h2
              id="novedades-cta"
              className="mx-auto mt-4 max-w-2xl font-display text-2xl font-semibold leading-snug tracking-tight text-sc-text sm:text-3xl"
            >
              Want to see these capabilities with your own data?
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-sc-text-muted">
              The public demo is read-only. To install the agent or coordinate a deployment, the channel is contact.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/demo"
                className="inline-flex items-center gap-2 rounded-md bg-sc-accent px-6 py-3 text-sm font-semibold text-sc-bg transition-colors hover:bg-[#7dd3fc]"
              >
                Open demo <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/en/contacto"
                className="rounded-md border sc-hairline px-6 py-3 text-sm font-semibold text-sc-text transition-colors hover:text-sc-accent"
              >
                Contact
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
