// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { sql } from 'drizzle-orm';
import { defaultQueryDb, queryRows, type QueryDb } from './db-rows';

export const OPERATORS_LIMIT = 200;

export type OperatorRole = 'admin' | 'operator';

export interface OperatorSummary {
  id: string;
  email: string;
  name: string;
  role: OperatorRole;
}

export interface OperatorAuthRecord extends OperatorSummary {
  passwordHash: string;
  status: string;
}

export async function findActiveOperatorByEmail(
  email: string,
  database: QueryDb = defaultQueryDb
): Promise<OperatorAuthRecord | null> {
  const rows = await queryRows<{
    id: string;
    email: string;
    name: string;
    role: string;
    password_hash: string;
    status: string;
  }>(
    database,
    sql`SELECT id, email, name, role, password_hash, status
        FROM operators
        WHERE email = ${email} AND status = 'active'
        LIMIT 1`
  );

  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role === 'admin' ? 'admin' : 'operator',
    passwordHash: row.password_hash,
    status: row.status,
  };
}

export async function findActiveOperatorById(
  operatorId: string,
  database: QueryDb = defaultQueryDb
): Promise<OperatorSummary | null> {
  const rows = await queryRows<Omit<OperatorSummary, 'role'> & { role: string }>(
    database,
    sql`SELECT id, email, name, role
        FROM operators
        WHERE id = ${operatorId} AND status = 'active'
        LIMIT 1`
  );
  const row = rows[0];
  if (!row) return null;
  return { ...row, role: row.role === 'admin' ? 'admin' : 'operator' };
}

export async function listActiveOperators(
  database: QueryDb = defaultQueryDb
): Promise<OperatorSummary[]> {
  const rows = await queryRows<Omit<OperatorSummary, 'role'> & { role: string }>(
    database,
    sql`SELECT id, email, name, role
        FROM operators
        WHERE status = 'active'
        ORDER BY name ASC, email ASC
        LIMIT ${OPERATORS_LIMIT}`
  );
  return rows.map((row) => ({
    ...row,
    role: row.role === 'admin' ? 'admin' : 'operator',
  }));
}

export async function markOperatorLogin(
  operatorId: string,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  await queryRows(
    database,
    sql`UPDATE operators SET last_login_at = now(), updated_at = now() WHERE id = ${operatorId}`
  );
}
