# Runbook — SIEM (Fase 6)

Cola de salida SIEM en la nube y syslog del agente. Todo queda tras
`FEATURE_SIEM` (web, apagada por defecto) y `[siem]`/`SIEM_SYSLOG_*` (agente).

## 1. Nube: `siem_outbox`

- Tabla `siem_outbox` (migración `0028`), retención 7 días
  (`RETENTION_SIEM_OUTBOX_DAYS`).
- Productores: alertas, acceso denegado a Trust Pages, eventos de dispositivo.
- Drenaje por lotes con reintentos acotados, backpressure y tope de tamaño.
- El agente consulta y confirma con Bearer de device:
  - `GET /api/ingest/siem/poll` — entrega eventos pendientes para su device.
  - `POST /api/ingest/siem/ack` — confirma entrega o fallo.
  Ambas rutas son internas (excluidas del contrato OpenAPI) y responden 404 con
  `FEATURE_SIEM=0`.

## 2. Agente: syslog

```toml
[siem]
syslog_host = "siem.example.internal"
syslog_port = 6514
syslog_tls = true
allow_private = false
```

Variables de entorno equivalentes: `SIEM_SYSLOG_HOST`, `SIEM_SYSLOG_PORT`,
`SIEM_SYSLOG_TLS`, `SIEM_ALLOW_PRIVATE`.

- Sin `syslog_host` el agente no consulta la cola SIEM.
- `allow_private=false` rechaza destinos en rangos privados (SSRF). Solo se
  habilita con `SIEM_ALLOW_PRIVATE=1` de forma explícita tras revisión de
  seguridad y prueba en red aislada.
- El payload es clase A/B: agregados sin PII cruda.

## 3. Operación y diagnóstico

1. Con `FEATURE_SIEM=0`, `/api/ingest/siem/*` devuelve 404 y no se encola nada.
2. Verificar entregas: revisar `delivered_at`, `attempts` y `last_error` en
   `siem_outbox`; los fallos persistentes se reintentan hasta el tope y luego se
   descartan por retención.
3. Rollback: apagar `FEATURE_SIEM`, vaciar `[siem]`/`SIEM_SYSLOG_HOST` y
   redesplegar la web anterior si hiciera falta.
