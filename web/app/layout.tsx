// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import { cookies } from "next/headers";
import "./globals.css";
// Banderas SVG locales: los emoji de bandera no se ven como bandera en Windows.
import "flag-icons/css/flag-icons.min.css";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";

// Fuentes locales (subset latin, los mismos archivos woff2 que servía Google):
// el build ya no descarga de fonts.googleapis.com y no puede fallar por red.
const spaceGrotesk = localFont({
  src: [{ path: "./fonts/space-grotesk-latin-var.woff2", weight: "400 700", style: "normal" }],
  variable: "--font-space-grotesk",
  display: "swap",
});

const plexMono = localFont({
  src: [
    { path: "./fonts/plex-mono-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/plex-mono-latin-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata = {
  metadataBase: new URL("https://sc-sentinel.vercel.app"),
  title: "SC-Sentinel",
  description: "Monitoreo de red con motor determinista local. La nube recibe señales agregadas, no paquetes crudos.",
};

// La CSP con nonce exige render dinámico por request: todas las páginas que
// usan este layout se renderizan en cada request.
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = (await cookies()).get("sc-locale")?.value === "en" ? "en" : "es";
  return (
    <html lang={locale} className={`${spaceGrotesk.variable} ${plexMono.variable}`}>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
