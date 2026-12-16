# ADR-0029 — RBAC `admin`/`operator`

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-02, PD-03 y PD-04 del plan de release v0.1.18.
- **Contexto:** ADR-0007 (single-device v1, cookie admin única), ADR-0028 (marco).
- **Relacionado:** `web/lib/auth/session.ts`, `web/lib/auth/resolve.ts`, `web/lib/db/migrations/0025_operators_role.sql` (Fase 1).

## 1. Decisión

El rol de la cuenta determina qué puede hacer. Se agrega `role text` a `operators` con relleno inicial `admin` para los operadores existentes (PD-02); las cuentas nuevas usan `operator`. El rol se lee de `operators.role` en cada petición; el claim del token no autoriza por sí solo (PD-03). Un cambio de rol surte efecto en el siguiente request.

`ADMIN_SECRET` se mantiene como acceso de emergencia sin identidad de operador (`operatorId: null`). Cada uso se registra con un log estructurado `admin_secret_used` que nunca incluye el valor del secreto.

## 2. Exclusión y consumidor

- **Exclusión v1:** spec v1 §21 y ADR-0007 fijan una única cookie admin sin RBAC. Este ADR la supersede solo para la separación de roles.
- **Consumidor:** propietario con cuentas `admin` y `operator`.

## 3. Matriz de permisos (resumen)

- **Admin:** gestión de devices, trust, operadores, configuración, mutaciones de blacklist y `/api/openapi` + `/docs/api`.
- **Operator:** alertas y lecturas definidas en la matriz de Fase 1; sin administración de dispositivos ni identidades.
- **Guest:** solo demo y su device demo.
- **Sin credencial:** 401. Rol insuficiente: 403. Bandera `FEATURE_RBAC` apagada: comportamiento actual.

## 4. Consecuencias

1. Migración `0025` aditiva; `SET NOT NULL`, `DEFAULT 'operator'` y `CHECK (role IN ('admin','operator'))`.
2. Las rutas nuevas de la fase responden 404 con `FEATURE_RBAC` apagada.
3. Las rutas de device-token (`/api/devices/[id]/blacklist`) quedan fuera del RBAC de sesión.

## 5. Rollback

Apagar `FEATURE_RBAC` restaura el comportamiento actual. La web anterior ignora `access` y la columna aditiva. El `DROP COLUMN` solo se ejecuta si se revierte el código y con N4.

## 6. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 1 y tabla 4.1.
- ADR-0028.
- `docs/runbooks/secret-rotation.md`.
