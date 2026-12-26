// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import type { Metadata } from 'next';
import { queryRangeSchema, type QueryRange } from '@/lib/schemas/query';
import { getDashboardAuth } from '@/lib/auth/dashboard';
import { resolveDeviceId } from '@/lib/query/device';
import { OtSummaryView } from '@/components/dashboard/OtSummaryView';

export const metadata: Metadata = {
  title: 'OT · SC-Sentinel',
  description: 'Vista operativa de activos y alertas OT.',
};

interface OtPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function OtPage({ searchParams }: OtPageProps) {
  const raw = await searchParams;
  const rawRange = typeof raw.range === 'string' ? raw.range : undefined;
  const parsed = queryRangeSchema.safeParse(rawRange);
  const range: QueryRange = parsed.success ? parsed.data : '1h';

  const auth = await getDashboardAuth();
  let deviceId: string | null = null;
  if (auth?.role === 'guest') {
    deviceId = auth.guest.deviceId;
  } else if (auth?.role === 'admin' || auth?.role === 'operator') {
    deviceId = await resolveDeviceId();
  }

  return <OtSummaryView range={range} deviceId={deviceId} />;
}