// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Rol del dashboard para componentes cliente (sidebar, topbar, chat, IA).

'use client';

import { createContext, useContext, type ReactNode } from 'react';

export interface DashboardRoleValue {
  role: 'admin' | 'operator' | 'guest';
  guestExpiresAt?: number;
  pdfEnabled?: boolean;
}

const DashboardRoleContext = createContext<DashboardRoleValue>({
  role: 'admin',
  pdfEnabled: false,
});

export function DashboardRoleProvider({
  role,
  guestExpiresAt,
  pdfEnabled = false,
  children,
}: DashboardRoleValue & { children: ReactNode }) {
  return (
    <DashboardRoleContext.Provider value={{ role, guestExpiresAt, pdfEnabled }}>
      {children}
    </DashboardRoleContext.Provider>
  );
}

export function useDashboardRole(): DashboardRoleValue {
  return useContext(DashboardRoleContext);
}
