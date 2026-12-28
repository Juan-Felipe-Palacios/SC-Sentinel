// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AlertRulesView } from '@/components/dashboard/AlertRulesView';
import { getDashboardAuth } from '@/lib/auth/dashboard';
import { isFeatureEnabled } from '@/lib/config/flags';

export const metadata: Metadata = {
  title: 'Reglas de alertas · SC-Sentinel',
  description: 'Reglas configurables de alertas por ventana.',
};

export default async function AlertRulesPage() {
  if (!isFeatureEnabled('FEATURE_ALERT_RULES')) redirect('/dashboard/alerts');
  const auth = await getDashboardAuth();
  if (!auth) redirect('/login');
  if (auth.role === 'guest') redirect('/dashboard/alerts');
  return <AlertRulesView canEdit={auth.role === 'admin'} />;
}
