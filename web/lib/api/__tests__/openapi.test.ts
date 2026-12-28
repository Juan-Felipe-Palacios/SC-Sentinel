// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Contrato OpenAPI 3.1: cobertura de rutas, RBAC y CSP del visor (Fase 11).

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { loadOpenApiDocument, OPENAPI_HTTP_METHODS, resolveOpenApiPath } from '@/lib/api/openapi';
import { buildDocsApiContentSecurityPolicy } from '@/lib/security/headers';

const WEB_ROOT = process.cwd();
const API_ROOT = path.join(WEB_ROOT, 'app', 'api');

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === '__tests__') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...routeFiles(full));
    else if (entry === 'route.ts') out.push(full);
  }
  return out;
}

function toOpenApiPath(file: string): string {
  const rel = path.relative(API_ROOT, path.dirname(file)).split(path.sep);
  const segments = rel.map((segment) => segment.replace(/^\[(.+)\]$/, '{$1}'));
  return `/api/${segments.join('/')}`;
}

function exportedMethods(source: string): string[] {
  return [...source.matchAll(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/g)].map(
    (match) => match[1]!.toLowerCase()
  );
}

function methodBlock(source: string, method: string): string {
  const start = source.search(new RegExp(`export\\s+async\\s+function\\s+${method}\\b`, 'i'));
  if (start === -1) return '';
  const rest = source.slice(start + 10);
  const nextExport = rest.search(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/);
  return nextExport === -1 ? rest : rest.slice(0, nextExport);
}

function expectedAuth(source: string, method: string): { role: 'admin' | 'operator'; guest: boolean } {
  const block = methodBlock(source, method);
  let role: 'admin' | 'operator' = 'operator';
  if (/requiredRole:\s*'admin'/.test(block) || /requireAdmin\(request\)/.test(block)) role = 'admin';
  if (/requiredRole\s*=\s*fields === null \? 'admin' : 'operator'/.test(block)) role = 'admin';
  if (/requiredRole:\s*'operator'/.test(block) && !/requiredRole:\s*'admin'/.test(block)) role = 'operator';
  const guest = /allowGuest:\s*true/.test(block);
  return { role, guest };
}

describe('OpenAPI 3.1 (Fase 11)', () => {
  const doc = loadOpenApiDocument();
  const yamlText = readFileSync(resolveOpenApiPath(), 'utf8');
  const scanned = routeFiles(API_ROOT).map((file) => {
    const source = readFileSync(file, 'utf8');
    return { path: toOpenApiPath(file), methods: exportedMethods(source), source };
  });

  it('declara OpenAPI 3.1 y versión 0.1.18', () => {
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(doc.info.version).toBe('0.1.18');
    expect(Object.keys(doc.paths).length).toBeGreaterThan(10);
  });

  it('cubre cada ruta y método de web/app/api/**/route.ts o lo excluye con motivo', () => {
    const exclusions = doc['x-sc-internal-routes'] ?? [];
    const excluded = new Map<string, Set<string>>();
    for (const entry of exclusions) {
      expect(entry.reason.trim().length).toBeGreaterThan(5);
      excluded.set(entry.path, new Set(entry.methods.map((m) => m.toLowerCase())));
    }

    const missing: string[] = [];
    for (const route of scanned) {
      for (const method of route.methods) {
        const publicOp = doc.paths[route.path]?.[method];
        const isExcluded = excluded.get(route.path)?.has(method) === true;
        if (!publicOp && !isExcluded) missing.push(`${method.toUpperCase()} ${route.path}`);
      }
    }
    expect(missing).toEqual([]);

    const orphans: string[] = [];
    for (const entry of exclusions) {
      const found = scanned.find((route) => route.path === entry.path);
      if (!found) {
        orphans.push(entry.path);
        continue;
      }
      for (const method of entry.methods) {
        if (!found.methods.includes(method.toLowerCase())) orphans.push(`${method} ${entry.path}`);
      }
    }
    expect(orphans).toEqual([]);
  });

  it('los esquemas de seguridad coinciden con authorize por ruta y método', () => {
    const mismatches: string[] = [];
    for (const route of scanned) {
      for (const method of route.methods) {
        const op = doc.paths[route.path]?.[method] as Record<string, unknown> | undefined;
        if (!op) continue;
        const expected = expectedAuth(route.source, method.toUpperCase());
        const security = (op.security ?? []) as Array<Record<string, unknown>>;
        const schemes = new Set(security.flatMap((item) => Object.keys(item)));
        const hasSession = schemes.has('sessionCookie');
        const hasBearer = schemes.has('adminBearer');
        const hasGuest = schemes.has('guestCookie');
        if (op['x-sc-required-role'] !== expected.role) {
          mismatches.push(`${route.path} ${method}: rol ${String(op['x-sc-required-role'])} != ${expected.role}`);
        }
        if ((op['x-sc-allow-guest'] === true) !== expected.guest) {
          mismatches.push(`${route.path} ${method}: allowGuest no coincide`);
        }
        if (!hasSession || !hasBearer || hasGuest !== expected.guest) {
          mismatches.push(`${route.path} ${method}: esquemas de seguridad inconsistentes`);
        }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('no publica secretos ni endpoints internos en paths', () => {
    expect(yamlText).not.toContain('x-sc-admin-secret');
    for (const entry of doc['x-sc-internal-routes'] ?? []) {
      expect(doc.paths[entry.path]).toBeUndefined();
    }
    const securitySchemes = Object.keys(doc.components?.securitySchemes ?? {});
    expect(securitySchemes.sort()).toEqual(['adminBearer', 'guestCookie', 'sessionCookie']);
  });

  it('el visor usa la CSP mínima del plan', () => {
    expect(buildDocsApiContentSecurityPolicy()).toBe(
      "default-src 'none'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    );
  });

  it('todas las operaciones tienen una respuesta 200/201 y errores 401/403', () => {
    const methods = new Set<string>(OPENAPI_HTTP_METHODS);
    const issues: string[] = [];
    for (const [route, item] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(item ?? {})) {
        if (!methods.has(method)) continue;
        const responses = ((op as Record<string, unknown>).responses ?? {}) as Record<string, unknown>;
        if (!responses['200'] && !responses['201']) issues.push(`${method} ${route}: sin éxito`);
        if (!responses['401'] || !responses['403']) issues.push(`${method} ${route}: sin 401/403`);
      }
    }
    expect(issues).toEqual([]);
  });
});
