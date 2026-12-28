// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Lectura y parseo del contrato OpenAPI (Fase 11, ADR — API de usuario).

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

export const OPENAPI_CONTENT_TYPE = 'application/yaml; charset=utf-8';
export const OPENAPI_CACHE_CONTROL = 'private, max-age=60';

/** Busca `docs/api/openapi.yaml` desde el cwd (web/ en runtime y tests). */
export function resolveOpenApiPath(): string {
  const candidates = [
    path.join(process.cwd(), '..', 'docs', 'api', 'openapi.yaml'),
    path.join(process.cwd(), 'docs', 'api', 'openapi.yaml'),
    path.join(process.cwd(), '..', '..', 'docs', 'api', 'openapi.yaml'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

export function readOpenApiYaml(): string {
  return readFileSync(resolveOpenApiPath(), 'utf8');
}

export interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string; description?: string; summary?: string };
  paths: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, unknown>; securitySchemes?: Record<string, unknown> };
  'x-sc-internal-routes'?: Array<{ path: string; methods: string[]; reason: string }>;
}

export function loadOpenApiDocument(): OpenApiDocument {
  return parse(readOpenApiYaml()) as OpenApiDocument;
}

export const OPENAPI_HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'] as const;
