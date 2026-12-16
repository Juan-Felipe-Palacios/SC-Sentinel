# ADR-0034 — Multi-dispositivo de un solo propietario

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-09 del plan de release v0.1.18.
- **Contexto:** spec v1 §21 y ADR-0007 (un solo device), D4 del roadmap (sin multi-tenant), ADR-0028 (marco).
- **Relacionado:** `web/lib/query/device.ts`, `web/lib/query/devices.ts`, Fase 5.

## 1. Decisión

Un solo propietario opera entre 2 y 20 devices activos desde una vista agregada, sin cuentas ni `account_id` y sin multi-tenant. `resolveDeviceScope` devuelve `{ deviceIds, aggregate }`: con `requestedDeviceId` activo devuelve `[id]` y `aggregate=false`; sin selección y con ≤ 20 activos devuelve todos ordenados por `name` y `aggregate=true`; con > 20 activos sin selección lanza `DeviceScopeLimitError` (400); con un device inexistente o revocado devuelve 404.

El guest no usa `resolveDeviceScope`: sigue con `resolveDeviceId` y su device demo, acotado por `SC_GUEST_DEVICE_ID`.

## 2. Exclusión y consumidor

- **Exclusión v1:** spec v1 §21 y ADR-0007 excluyen multi-dispositivo. Este ADR los supersede solo para los devices de un mismo propietario.
- **Consumidor:** propietario con 2–20 devices propios.

## 3. Consecuencias

1. `GET /api/devices?fields=id,name` devuelve `{ devices: [{ id, name }] }` en orden `name ASC`; `fields` inválido o > 20 activos sin selección responde 400.
2. Las vistas agregadas suman bytes, paquetes y alertas por device y día; el selector muestra id y nombre, nunca IP ni MAC.
3. La baja de un device elimina también `daily_trends` y tablas hijas en el mismo CTE, conservando auditorías.
4. Con `FEATURE_MULTIDEVICE` apagada, el selector y la ruta multi-device quedan ocultos.

## 4. Rollback

Desplegar la versión anterior compatible (no anterior a la Fase 3 tras aplicar `0026`) y apagar `FEATURE_MULTIDEVICE`. Las columnas aditivas no rompen.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 5 y tabla 4.1.
- ADR-0028, ADR-0007.
