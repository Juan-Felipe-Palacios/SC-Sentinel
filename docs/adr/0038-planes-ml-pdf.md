# ADR-0038 — Planes, ML de anomalías y export PDF

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-13, PD-14 y PD-15 del plan de release v0.1.18.
- **Contexto:** spec v1 §21 (PDF excluido), ADR-0005 (IA por lotes), ADR-0025 (banco sintético), ADR-0028 (marco).
- **Relacionado:** Fases 2, 9 y 10 del plan de release v0.1.18.

## 1. Decisiones

### 1.1 Planes (PD-13)

La retención y los topes de export se configuran por variables de entorno (`RETENTION_*`, `EXPORT_*`) validadas al arrancar. Un valor inválido falla el arranque con el nombre de la variable. No hay tabla de planes, tiers comerciales ni cobro.

### 1.2 ML de anomalías (PD-14)

El agente calcula una línea base local por device y señal y envía candidatos anotados; el LLM de la nube solo interpreta candidatos con señales citadas. No se envían datos de clase C ni se usa un proveedor nuevo. Sin presupuesto o con timeout, la alerta determinista se emite igual. La UI distingue “detección” de “interpretación de IA”.

### 1.3 Export PDF (PD-15)

El PDF se genera con `pdf-lib@1.17.1` (MIT, JavaScript puro, sin Chromium ni binarios nativos). Antes de instalar se verifican `license` y `engines` del paquete. Criterio de aborto: si la licencia no es permisiva (MIT, Apache-2.0 o BSD) o los `engines` no cubren la versión de Node del proyecto, la fase se detiene y se devuelve al propietario; no se instala `pdf-lib`. El PDF no exporta nombres de host (`hosts+pdf` responde 400) ni `device_id`.

## 2. Exclusión y consumidor

- **Exclusión v1:** spec v1 §21 excluye export PDF. Este ADR la supersede solo para el PDF de agregados clase A/B.
- **Consumidor:** operador que entrega un informe a un tercero (PDF) y propietario (planes y ML).

## 3. Consecuencias

1. Cada capacidad queda detrás de su bandera: `FEATURE_PLANS`, `FEATURE_ML`, `FEATURE_PDF`.
2. La tabla de anomalías y su estado tienen retención de 30 días y entrada en `/legal/privacy`.
3. El PDF se registra en `export_logs` con bytes y filas reales.
4. No se inventan tasas de acierto ni de falsos positivos.

## 4. Rollback

Apagar la bandera correspondiente (`FEATURE_PLANS`, `FEATURE_ML` o `FEATURE_PDF`) y desplegar la versión anterior. Las tablas son aditivas y se limpian por retención.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fases 2, 9 y 10; tabla 4.1.
- ADR-0025, ADR-0028.
