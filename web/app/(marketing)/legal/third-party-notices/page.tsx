// SC-Sentinel — Avisos de terceros (M3 Task 6, publicada con sign-off del equipo, nov 2026).
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import Link from "next/link";
import { SniffnetLicenseAppendix } from "@/components/legal/SniffnetLicenseAppendix";

export const metadata = {
  metadataBase: new URL("https://sc-sentinel.vercel.app"),
  title: "SC-Sentinel — Avisos de terceros",
  description:
    "Componentes de terceros incorporados en SC-Sentinel (MaxMind GeoLite2, crates y paquetes npm) con sus licencias y obligaciones.",
  alternates: {
    canonical: "https://sc-sentinel.vercel.app/legal/third-party-notices",
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: "SC-Sentinel — Avisos de terceros",
    description:
      "SC-Sentinel es software propietario de Strategic Connex; incorpora componentes de terceros bajo sus propias licencias.",
    url: "https://sc-sentinel.vercel.app/legal/third-party-notices",
    siteName: "SC-Sentinel",
    locale: "es_AR",
    type: "website",
  },
};

const datos = [
  ["MaxMind GeoLite2 (Country / ASN, .mmdb)", "Geolocalización de hosts (sc-geo)", "GeoLite End User License Agreement (EULA) de MaxMind"],
];

const runtimeNpm = [
  ["Next.js 15.5.28", "MIT"],
  ["React 19 / React DOM 19", "MIT"],
  ["TypeScript 5.9", "Apache-2.0"],
  ["Tailwind CSS 4 (@tailwindcss/postcss)", "MIT"],
  ["@neondatabase/serverless", "MIT"],
  ["drizzle-orm", "Apache-2.0"],
  ["jose", "MIT"],
  ["lucide-react", "ISC"],
  ["flag-icons 7.6.0", "MIT"],
  ["recharts", "MIT"],
  ["swr", "MIT"],
  ["date-fns", "MIT"],
  ["zod", "MIT"],
];

const depsDev = [
  "ESLint 9 + eslint-config-next 15.5.28 + @eslint/eslintrc — MIT",
  "Vitest 5 — MIT",
  "drizzle-kit — MIT (verificar audit por release)",
  "@types/node, @types/react, @types/react-dom — MIT",
];

export default function ThirdPartyNotices() {
  return (
    <article className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
      <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-sc-accent">
        Legal · Strategic Connex
      </p>
      <h1 className="mt-4 font-display text-3xl font-semibold leading-tight tracking-tight text-sc-text sm:text-4xl">
        Avisos de terceros
      </h1>
      <p className="mt-3 text-sm text-sc-text-muted">Última actualización: noviembre de 2026.</p>
      <p className="mt-6 text-sm leading-relaxed text-sc-text-muted">
        SC-Sentinel es software propietario de <strong>Strategic Connex</strong> e incorpora componentes de terceros
        bajo sus propias licencias. Las obligaciones de cada uno se respetan listándolos aquí.
      </p>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">1. Código fuente de terceros</h2>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          SC-Sentinel incluye módulos derivados de <strong>Sniffnet v1.5.1</strong> (commit{" "}
          <code>1575c1d71ea720058aca36e8b460d7b8dc3c8d1c</code>), Copyright (c) 2022{" "}
          <strong>Giuliano Bellini y colaboradores</strong>, bajo licencia dual <strong>MIT OR Apache-2.0</strong>.
          Los módulos afectados son <code>sc-capture</code> (parser y tipos de flujo) y <code>sc-geo</code>{" "}
          (integración MaxMind). Fueron adaptados y posteriormente reescritos conservando su semántica y API
          pública; la reescritura no fue clean-room. Strategic Connex atribuye a Sniffnet las porciones
          derivadas que subsistan y conserva el aviso y los textos completos de ambas licencias en el Anexo A.
        </p>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">2. Bases de datos embebidas</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm leading-relaxed text-sc-text-muted">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-[0.18em] text-sc-text-muted">
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Componente</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Uso</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Licencia / condición</th>
              </tr>
            </thead>
            <tbody>
              {datos.map(([comp, uso, lic]) => (
                <tr key={comp}>
                  <td className="border-b sc-hairline py-2 pr-4">{comp}</td>
                  <td className="border-b sc-hairline py-2 pr-4">{uso}</td>
                  <td className="border-b sc-hairline py-2">{lic}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          This product includes GeoLite Data created by MaxMind, available from{" "}
          <a
            className="text-sc-accent hover:text-[#7dd3fc]"
            href="https://www.maxmind.com"
            target="_blank"
            rel="noreferrer"
          >
            maxmind.com
          </a>.
        </p>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          La licencia vigente es el EULA de GeoLite2. CC BY-SA 4.0 corresponde a versiones anteriores a diciembre de
          2019 y no aplica a las bases incluidas en esta release.
        </p>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">2 bis. Fuentes web</h2>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Space Grotesk e IBM Plex Mono se sirven desde el propio build (archivos <code>woff2</code> del proyecto),
          no desde Google Fonts. Ambas usan SIL Open Font License 1.1 y se distribuyen sin modificar ni renombrar.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm leading-relaxed text-sc-text-muted">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-[0.18em] text-sc-text-muted">
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Componente</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Uso</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Licencia / condición</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border-b sc-hairline py-2 pr-4">Space Grotesk (variable 400–700, latin)</td>
                <td className="border-b sc-hairline py-2 pr-4">Tipografía de interfaz</td>
                <td className="border-b sc-hairline py-2">
                  SIL OFL-1.1 — Copyright 2020 The Space Grotesk Project Authors
                </td>
              </tr>
              <tr>
                <td className="border-b sc-hairline py-2 pr-4">IBM Plex Mono (400 / 500, latin)</td>
                <td className="border-b sc-hairline py-2 pr-4">Tipografía monoespaciada</td>
                <td className="border-b sc-hairline py-2">
                  SIL OFL-1.1 — Copyright © 2017 IBM Corp. (Reserved Font Name &quot;Plex&quot;)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          El texto completo de ambas licencias está en <code>docs/legal/fonts/</code> del repositorio.
        </p>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">3. Software del entorno (no redistribuido)</h2>
        <ul className="list-disc space-y-1 pl-6 text-sm leading-relaxed text-sc-text-muted">
          <li><strong>Npcap (Windows)</strong> — driver de captura de paquetes. Lo instala el usuario; SC-Sentinel no lo redistribuye.</li>
          <li><strong>libpcap (Linux)</strong> — driver de captura de paquetes. Licencia BSD-style, provista por el sistema operativo.</li>
        </ul>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">4. Crates de Rust (agente)</h2>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Licencias dominantes: <strong>MIT / Apache-2.0</strong> (ecosistema Rust). El inventario completo y auditado
          se regenera en cada release con <code>cargo deny check --license</code> y <code>cargo audit</code>. Los
          principales al momento de esta publicación: tokio, serde / serde_json, schemars, thiserror, anyhow, tracing,
          reqwest (rustls), rusqlite, backoff, config, clap, uuid / ulid, sha2, hmac, secrecy, flate2, zstd (opcional),
          insta (dev), proptest (dev), windows-service, pcap, etherparse.
        </p>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">5. Web (npm)</h2>
        <p className="text-sm leading-relaxed text-sc-text-muted">
          Licencias dominantes: <strong>MIT / Apache-2.0</strong>. La fuente auditable de cada pre-release es
          <code> pnpm licenses list</code>; esta lista es la foto al publicar esta página (inventario real de
          <code> web/package.json </code>).
        </p>
        <h3 className="font-display text-base font-semibold text-sc-text">Runtime</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm leading-relaxed text-sc-text-muted">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-[0.18em] text-sc-text-muted">
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Paquete</th>
                <th className="border-b sc-hairline pb-2 font-mono font-medium">Licencia</th>
              </tr>
            </thead>
            <tbody>
              {runtimeNpm.map(([pkg, lic]) => (
                <tr key={pkg}>
                  <td className="border-b sc-hairline py-2 pr-4">{pkg}</td>
                  <td className="border-b sc-hairline py-2">{lic}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="font-display text-base font-semibold text-sc-text">Desarrollo</h3>
        <ul className="list-disc space-y-1 pl-6 text-sm leading-relaxed text-sc-text-muted">
          {depsDev.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight text-sc-text">6. Obligaciones operativas</h2>
        <ol className="list-decimal space-y-1 pl-6 text-sm leading-relaxed text-sc-text-muted">
          <li>El inventario se regenera antes de cada release (checklist de <code>testing/release-checklist.md</code>).</li>
          <li>Esta página se actualiza junto con cada cambio de dependencias que incorpore nuevo componente o cambie licencia.</li>
          <li>Este producto incluye módulos derivados de Sniffnet v1.5.1, Copyright (c) 2022 Giuliano Bellini y colaboradores, bajo licencia dual MIT OR Apache-2.0. El aviso y los textos de ambas licencias se conservan en la sección 1 y en el Anexo A. Las reescrituras posteriores no eliminan esta atribución.</li>
          <li>Los componentes no descritos en esta página requieren revisión previa al merge (cargo-deny y las licencias npm fallan en CI antes, normalmente).</li>
        </ol>
        <p className="mt-6 text-xs leading-relaxed text-sc-text-muted">
          Texto fuente: <code>docs/legal/THIRD_PARTY_NOTICES.md</code>. Preguntas: <Link className="text-sc-accent hover:text-[#7dd3fc]" href="/contacto">/contacto</Link>.
        </p>
      </section>

      <SniffnetLicenseAppendix />
    </article>
  );
}
