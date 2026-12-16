# ADR-0028 — Supersesión del alcance v1 (marco)

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** programa v0.1.18 (PD-01 y registro de supersesión del plan).
- **Contexto:** spec v1 §21, ADR-0007 (single-device v1).
- **Relacionado:** `docs/plans/plan-release-v0.1.18.md` §Registro de supersesión y §4.1.

## 1. Decisión

El programa de once mejoras de v0.1.18 incorpora capacidades que el spec v1 §21 y ADR-0007 excluían: RBAC `admin`/`operator`, multi-dispositivo, export PDF, SIEM, API pública/OpenAPI, auto-update y el resto de mejoras. La exclusión no se ignora: se registra con consumidor nombrado y ADR propio.

Cada mejora queda detrás de su bandera `FEATURE_*`, apagada por defecto, hasta que se cumpla el gate de su fase. Sin consumidor nombrado no se publica como API abierta.

## 2. Exclusiones, consumidor y ADR

| Mejora | Exclusión v1 | Consumidor que la habilita | ADR |
|---|---|---|---|
| RBAC `admin`/`operator` | §21, ADR-0007 (cookie admin única, sin RBAC) | Propietario con cuentas admin/operator | ADR-0029 |
| Alertas por canal y device | Extiende D10 y ADR-0007 (webhook único) | Propietario con Slack y Teams | ADR-0030 |
| Totales reales | Sin exclusión; campo aditivo | Propietario y tendencias (Fase 4) | ADR-0031 |
| Retención de tendencias | Sin exclusión; tabla nueva | Propietario | ADR-0032 |
| OpenAPI y visor | §21 (API pública) | Consumidor externo identificado; sin él, solo YAML y ruta admin | ADR-0033 |
| Multi-dispositivo | §21, ADR-0007 (un solo device) | Propietario con 2–20 devices propios | ADR-0034 |
| Auto-update | Sin exclusión; capacidad nueva | Propietario (opt-in) | ADR-0035 |
| SIEM | §21 | Destino SIEM concreto del propietario | ADR-0036 |
| Motor de alertas | Sin exclusión; piso determinista existente | Propietario | ADR-0037 |
| Planes, ML y PDF | §21 (export PDF) | Operador que entrega un informe a un tercero y propietario | ADR-0038 |

## 3. Consecuencias

1. Los ADR-0029 a ADR-0038 citan su exclusión, su consumidor y su rollback.
2. Las exclusiones de §21 y ADR-0007 quedan superseded solo en el alcance de cada ADR; el resto del spec v1 sigue vigente.
3. Ninguna mejora se activa en producción sin su gate y sin la autorización del nivel correspondiente de `AGENTS.md` §3.

## 4. Rollback

Desactivar la bandera de la mejora y desplegar la versión anterior. Las migraciones son aditivas (con la excepción documentada de `0026` en ADR-0030) y no se borran columnas ni tablas sin N4.

## 5. Referencias

- `docs/superpowers/specs/SC-Sentinel-Spec-Completo-2026-11-03.md` §21.
- `docs/adr/0007-single-device-v1.md`.
- `docs/plans/plan-release-v0.1.18.md` (Registro de supersesión, tabla 4.1).
- ADR-0029 a ADR-0038.
