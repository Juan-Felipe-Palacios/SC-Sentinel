// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Rol del dashboard para componentes cliente (sidebar, topbar, chat, IA).

'use client';

import { createContext, useContext, type ReactNode } from 'react';

export interface DashboardRoleValue {
  role: 'admin' | 'operator' | 'guest';
  guestExpiresAt?: number;
  pdfEnabled?: boolean;
  trendsEnabled?: boolean;
  multideviceEnabled?: boolean;
  alertRulesEnabled?: boolean;
  mlEnabled?: boolean;
}

const DashboardRoleContext = createContext<DashboardRoleValue>({
  role: 'admin',
  pdfEnabled: false,
  trendsEnabled: false,
});

export function DashboardRoleProvider({
  role,
  guestExpiresAt,
  pdfEnabled = false,
  trendsEnabled = false,
  multideviceEnabled = false,
  alertRulesEnabled = false,
  mlEnabled = false,
  children,
}: DashboardRoleValue & { children: ReactNode }) {
  return (
    <DashboardRoleContext.Provider value={{ role, guestExpiresAt, pdfEnabled, trendsEnabled, multideviceEnabled, alertRulesEnabled, mlEnabled }}>
      {children}
    </DashboardRoleContext.Provider>
  );
}

export function useDashboardRole(): DashboardRoleValue {
  return useContext(DashboardRoleContext);
}
