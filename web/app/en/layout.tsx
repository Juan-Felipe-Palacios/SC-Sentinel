// SC-Sentinel — layout público en inglés (/en/*).
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import MarketingLayout from "@/app/(marketing)/layout";

export default function EnglishMarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <MarketingLayout locale="en">{children}</MarketingLayout>;
}
