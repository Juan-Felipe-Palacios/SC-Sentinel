# Política de privacidad — DRAFT (revisión legal antes de publicar en M3)

> **Estado:** borrador interno para Strategic Connex. **No publicar** sin revisión legal. Ámbito v1: `sc-sentinel.vercel.app` (landing pública + dashboard de uso interno; single-device — ADR-0007). Marco de referencia si se publica con formularios: Ley 25.326 de Protección de Datos Personales (Argentina).

## 1. Qué recoge el sistema

**Del nodo local (agente):**
- Señales agregadas de tráfico por ventana de 30 segundos: conteos de bytes/paquetes, puertos y protocolos dominantes, países y cantidad de hosts, alertas generadas por reglas locales.
- Métricas de salud del agente (paquetes vistos/descartados, uso de CPU/memoria, estado del spool).

**Identificadores:**
- Clave de host hasheada (`host_key`, HMAC truncada) como único identificador de host en la nube. **A partir de la versión nueva del agente** (posterior a la 0.1.12), la IP textual, el nombre de host y la MAC no salen del nodo: el agente anula `ip_display` antes de serializar. La 0.1.12 y anteriores todavía envían `ip_display` cuando `anonymize_hosts=false` y `device.hostname` en cada sync; el ingest los anula y no los persiste. El panel no muestra esa IP ni resuelve DNS inverso sobre el valor.
- En la versión nueva, `anonymize_hosts` ya no cambia lo que llega a la nube: con `true` el agente ni siquiera construye `ip_display`; con `false` lo usa solo del lado local. En la 0.1.12 y anteriores, `false` hacía viajar la IP (contrato `ingest-api.v1.md` §1.2).
- Identificadores técnicos del dispositivo (`device_id`, versión del agente) para administrar el enrollment.

**Del sitio público:** la landing no recaba datos personales: no hay formularios ni campos de recolección. El contacto se realiza por el perfil de LinkedIn del responsable (ver `/contacto`), plataforma de un tercero; el contenido de esa conversación no se copia a nuestros sistemas.

## 2. Qué NO recoge

- Paquetes crudos ni contenido de tráfico (nunca se envían ni guardan).
- Flujos individuales: solo agregación por ventana.
- IPs reales, nombres de host ni MAC en las ventanas de tráfico **persistidas en la nube**: la versión nueva del agente no los envía en el snapshot; la 0.1.12 y anteriores los envían, pero el ingest los anula y no los guarda. Excepción documentada: el inventario de dispositivos (ADR-0043, v0.2.0) se describe en §2.1.
- Credenciales: el token del agente se guarda hasheado (SHA-256); el plaintext se muestra una única vez al crear.

## 2.1 Inventario de dispositivos (v0.2.0, ADR-0043)

Con el descubrimiento de dispositivos habilitado (opt-in, desactivado por defecto), el agente envía a la nube un inventario de los equipos vistos en la LAN: `device_key` (HMAC-SHA256 de la MAC con clave propia del nodo), IP (`ip_display`), nombre de host, MAC, fabricante del NIC (registro OUI de IEEE, consultado en el nodo), modelo (si el propio equipo lo anuncia), tipo estimado, familia de sistema operativo, fuentes y confianza.

- **Anonimización:** con `anonymize_hosts=true` la IP, el nombre de host, la MAC y el modelo se envían como `null` con causa `anonymized` (decisión O-2, 2027-01-02).
- **Cifrado en reposo:** la MAC y el modelo se guardan cifrados con AES-GCM y una clave que vive fuera de la base de datos (decisión O-1).
- **Visibilidad:** la MAC se muestra enmascarada por defecto; revelarla o exportarla exige un rol autorizado y queda auditado (decisión O-4).
- **Sin venta ni publicidad:** el inventario solo se usa para mostrar los dispositivos del cliente en su panel.
- **Retención:** 30 días desde el último avistamiento (`last_seen`); luego se borra por la limpieza diaria.

## 3. Retención

| Dato | Retención |
|---|---|
| Ventanas/snapshots (flow_windows) | 7 días |
| Alertas | 30 días |
| Métricas de salud | 7 días |
| Insights de IA | 15 días |
| Registro de batches (idempotencia) | 2 días |
| Inventario de dispositivos (`device_inventory`: IP, hostname, MAC, modelo, fabricante, tipo, SO) | 30 días |

Purga automática diaria (03:00 UTC). Si el spool local del agente supera su cota (500 MB / 7 días), se descartan los datos más antiguos por FIFO y la pérdida queda reflejada en la salud del agente (nunca es silenciosa).

## 4. Procesamiento por terceros

| Tercero | Rol | Nota |
|---|---|---|
| Vercel | hosting y ejecución de la aplicación | aplica su DPA estándar; la ingesta viaja cifrada (HTTPS) |
| Neon | base de datos Postgres gestionada | verificar área/región y DPA de Neon antes de publicar |
| Google Gemini, OpenRouter y Groq | procesamiento temporal de hechos agregados para el análisis IA | modelos "free"; reciben solo señales agregadas normalizadas, sin PII (ADR-0005) |
| MaxMind | geolocalización off-line (base embebida) | el país se calcula en el nodo local; no hay consulta online |

## 5. Seguridad

- Autenticación: token de agente (rotación manual) + cookie de administración firmada.
- Transporte: HTTPS only; payload comprimido (gzip) con límite 128 KB.
- Logs sin datos sensibles: nunca se registran tokens completos, header Authorization ni payloads crudos.
- Identificadores de host hasheados (HMAC truncada) y, en la versión nueva del agente, saneamiento de clase C en el nodo antes de enviar — ver también `/security`.

## 6. Derechos / contacto

El responsable del tratamiento es Strategic Connex. Los titulares de los datos procesados por el sistema pueden solicitar acceso, actualización o supresión escribiendo al contacto del sitio (`/contacto`, perfil de LinkedIn del responsable).

---

**Pendientes antes de M3** (checklist del revisor legal):
- [x] Definir titular/domicilio/contacto oficial de Strategic Connex → decisión del equipo (nov 2026): titular "Strategic Connex" sin domicilio físico publicado; contacto exclusivamente por `/contacto`.
- [x] Confirmar condiciones de cada DPA de terceros (Vercel, Neon, Google, OpenRouter, Groq) → se mantiene la tabla de §4; sin publicación de DPA propios.
- [x] Verificar formulación aplicable (Ley 25.326) → el sistema procesa señales agregadas de red y el sitio publica un canal de contacto, por lo que rige Ley 25.326.
- [x] Publicar en `/legal/privacy` la versión pulida → publicada en M3 (feat(legal)).
