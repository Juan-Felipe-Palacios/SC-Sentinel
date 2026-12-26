// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isFeatureEnabled } from '@/lib/config/flags';
import { TrendsRangeSchema, type TrendsRange } from '@/lib/schemas/trends';
import { TrendsView } from '@/components/dashboard/TrendsView';

export const metadata: Metadata = {
  title: 'Tendencias · SC-Sentinel',
  description: 'Serie diaria agregada de tráfico y alertas.',
};

interface TrendsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function TrendsPage({ searchParams }: TrendsPageProps) {
  if (!isFeatureEnabled('FEATURE_TRENDS')) notFound();

  const raw = await searchParams;
  const parsed = TrendsRangeSchema.safeParse(typeof raw.range === 'string' ? raw.range : undefined);
  const range: TrendsRange = parsed.success ? parsed.data : '30d';

  return <TrendsView initialRange={range} />;
}
