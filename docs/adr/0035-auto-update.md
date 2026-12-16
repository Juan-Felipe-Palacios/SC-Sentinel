# ADR-0035 — Confianza de auto-update

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-10 del plan de release v0.1.18.
- **Contexto:** modelo de confianza del agente, ADR-0007, ADR-0028 (marco).
- **Relacionado:** `agent/crates/sc-agent/src/update.rs`, `scripts/apply-agent-update.ps1`, `.github/workflows/release.yml` (Fase 7).

## 1. Decisión

El agente consulta un manifiesto HTTPS en una URL estable (`auto-update.json` publicado como asset de la release) y solo aplica si `auto_update.enabled=true` (opt-in, apagado por defecto) y el `size` y el SHA256 del ZIP coinciden con el manifiesto. No hay firma offline ni gestión de claves (PD-10).

Si el manifiesto falta, no es válido o su versión no es mayor que la instalada, el agente no actualiza, registra `auto_update_skipped` con el motivo y continúa; no reintenta en el mismo ciclo.

## 2. Exclusión y consumidor

- **Exclusión v1:** ninguna; es una capacidad nueva.
- **Consumidor:** propietario que habilita la actualización opt-in en sus nodos.

## 3. Consecuencias

1. Una URL estable y un SHA256 del mismo origen no protegen contra un origen comprometido; es un riesgo residual documentado.
2. El helper `apply-agent-update.ps1` detiene el servicio con un solo ciclo, guarda `.bak` + `.bak.sha256` con ACL restringida, verifica con `verify-agent.ps1`, hace health check y restaura el `.bak` si falla.
3. La prueba se hace en una máquina de prueba, nunca en producción.
4. El tag no se mueve ni se reemplazan assets publicados.

## 4. Rollback

Restaurar `C:\ProgramData\SC-Sentinel\backup\sc-sentinel-agent.exe.bak` + `.bak.sha256` y el binario anterior; apagar `auto_update.enabled`.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 7 y tabla 4.1.
- ADR-0028.
