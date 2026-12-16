# ADR-0033 — OpenAPI y visor autohospedado

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-08 del plan de release v0.1.18.
- **Contexto:** spec v1 §21 (API pública excluida), ADR-0028 (marco).
- **Relacionado:** `docs/api/openapi.yaml`, `web/app/api/openapi/route.ts`, `web/app/docs/api/page.tsx` (Fase 11).

## 1. Decisión

El contrato de la API de usuario se escribe a mano en YAML (OpenAPI 3.1) y es la fuente de verdad. `GET /api/openapi` sirve el YAML con `Content-Type: application/yaml`; el visor `/docs/api` es un componente de servidor con HTML nativo, sin JavaScript de cliente ni CDN, y aplica una CSP mínima.

La ruta y el visor son **admin-only** hasta que exista un consumidor externo identificado. La extensión raíz `x-sc-internal-routes` es la fuente única de inclusiones y exclusiones y la base de la matriz de rutas excluidas de la Fase 1.

## 2. Exclusión y consumidor

- **Exclusión v1:** spec v1 §21 excluye la API pública. Este ADR la supersede solo con un consumidor externo identificado; sin él, la ruta queda admin-only.
- **Consumidor:** consumidor externo identificado; mientras no exista, el propietario como administrador.

## 3. Consecuencias

1. `x-sc-admin-secret` no se documenta como flujo interactivo; no se documentan endpoints internos.
2. Un test falla si una ruta o método de `web/app/api/**/route.ts` no está en `paths` ni en `x-sc-internal-routes`.
3. Las operaciones de `/api/openapi` y `/docs/api` responden 403 a operator y guest, 200 a admin.
4. El visor no hace requests externos.

## 4. Rollback

Eliminar la ruta y el visor; el YAML es aditivo y no afecta datos.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 11 y tabla 4.1.
- ADR-0028.
- `web/lib/security/headers.ts`.
