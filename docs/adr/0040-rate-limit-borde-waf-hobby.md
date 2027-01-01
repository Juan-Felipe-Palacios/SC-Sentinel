# ADR-0040 — Rate limit en el borde con la regla WAF de Vercel Hobby

**Fecha:** 2026-12-31 · **Estado:** Aceptada · **Relacionadas:** auditoría de seguridad 2026-11-09 (M4), `docs/security/audit-2026-11-09.md`, AGENTS.md §11, `web/lib/rate-limit/ingest.ts`

## Contexto

La auditoría 2026-11-09 dejó abierto M4: los límites de `/api/auth/login`, `/api/chat` y otras rutas viven en un `Map` en memoria por instancia (`web/lib/rate-limit/ingest.ts`), de modo que una instancia nueva o un ataque distribuido pueden eludirlos. La propuesta original evaluaba Vercel Firewall o una tabla Postgres `rate_limits`.

Una tabla Postgres despierta cómputo de Neon en cada petición y acopla la disponibilidad del límite al presupuesto de CU-horas (PD-17: techo 70 CU-h/mes, objetivo ≤45 CU-h/30d). Además, la fuente oficial consultada el 2026-12-31 (`https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting` y `https://vercel.com/docs/plans/hobby`) confirma que **WAF Rate Limiting está disponible en todos los planes**, incluido Hobby: una regla por proyecto, claves de conteo IP o JA4 Digest, ventana de 10 s a 10 min, 1.000.000 requests incluidas y algoritmo Fixed Window. La regla consume una de las 3 reglas personalizadas del proyecto.

## Decisión

1. **No** se crea una tabla Postgres de rate limit. Los límites en memoria se conservan como primera barrera por instancia.
2. Se usa la única regla WAF Rate Limiting disponible en Hobby como barrera de borde para la ruta de mayor exposición y consumo de créditos de IA: `/api/chat`. Si el propietario prefiere priorizar el login, la regla puede apuntar a `/api/auth/login` sin cambiar código; la decisión de la ruta se revisa con el tráfico real antes de publicarla.
3. La publicación de la regla es una operación **N3** (Vercel producción) y requiere un «dale» explícito. Primero se observa en modo log si el plan lo permite; luego se activa el bloqueo con `429`.
4. La regla usa Fixed Window, clave IP, ventana de 10 minutos y un umbral inicial conservador alineado con el límite de aplicación (6 requests/min para chat, ajustado a la ventana disponible de 10 min). El valor exacto se valida con tráfico real y se registra en la evidencia de publicación.
5. No se usan funciones de pago (Token Bucket, reglas adicionales) ni se contrata un plan superior. Si el límite de 1M requests incluidas se agota, el plan de contingencia es reducir la ventana/umbral y volver al límite en memoria, documentando el incidente.

## Consecuencias

- El límite de borde no depende de Neon ni añade CU-horas.
- Hobby solo permite una regla WAF Rate Limiting: no se pueden cubrir simultáneamente chat y login con reglas separadas.
- La publicación y el monitoreo en producción quedan pendientes de autorización N3; hasta entonces M4 sigue abierto en el registro `docs/plans/deuda-seguridad-ot.md`.
- Rollback: eliminar o desactivar la regla WAF desde Vercel; los límites en memoria siguen activos.
