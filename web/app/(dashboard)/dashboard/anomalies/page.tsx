// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AnomaliesView } from '@/components/dashboard/AnomaliesView';
import { getDashboardAuth } from '@/lib/auth/dashboard';
import { isFeatureEnabled } from '@/lib/config/flags';

export const metadata: Metadata = {
  title: 'Anomalías · SC-Sentinel',
  description: 'Candidatos de anomalía contra la línea base local.',
};

export default async function AnomaliesPage() {
  if (!isFeatureEnabled('FEATURE_ML')) redirect('/dashboard/overview');
  const auth = await getDashboardAuth();
  if (!auth) redirect('/login');
  if (auth.role === 'guest') redirect('/dashboard/overview');
  return <AnomaliesView canEdit={auth.role === 'admin'} />;
}
