# G1: export de Neon y preparación del piloto OT

**Estado:** preparado; no ejecutado.

**Fecha de preparación:** 2026-12-06.

**Alcance:** define el formato mínimo de G1 y el checklist previo del piloto pasivo. No autoriza consultas a producción, cambios de sync, captura OT ni despliegues.

## 1. Export mínimo para G1

El export debe permitir comparar consumo de cómputo, volumen ingerido y frescura sobre el mismo período. No se acepta una captura suelta sin fecha, rango ni definición de sus métricas.

Este es un formato normalizado de evidencia del proyecto; no presupone que Neon ofrezca una descarga nativa con este mismo esquema.

### 1.1 Paquete de evidencia

Entregar un archivo JSON agregado con la estructura de abajo. Los valores `null` significan **no medido**; no se reemplazan por cero. Si el panel ofrece filas diarias, usar una fila por día UTC. Si solo ofrece un total del período, conservar ese total y declarar `granularity: "period"`; no repartirlo artificialmente por día.

```json
{
  "schema": "sc-sentinel.neon-cu-baseline.v1",
  "project_alias": "prod-main",
  "plan_as_displayed": "",
  "source": {
    "name": "Neon Console usage",
    "url": "https://console.neon.tech/",
    "captured_at_utc": "",
    "raw_evidence_ref": ""
  },
  "period": {
    "start_utc": "",
    "end_utc": "",
    "timezone": "UTC",
    "granularity": "day"
  },
  "rows": [
    {
      "bucket_start_utc": "",
      "bucket_end_utc": "",
      "compute_cu_hours": null,
      "windows_ingested": null,
      "ingest_payload_bytes": null,
      "freshness_sample_count": null,
      "freshness_p50_seconds": null,
      "freshness_p95_seconds": null,
      "clock_skew_bound_seconds": null,
      "notes": ""
    }
  ]
}
```

### 1.2 Definiciones y reglas de registro

| Campo | Definición | Procedencia / validación |
|---|---|---|
| `project_alias` | Alias estable como `prod-main`; nunca el ID o nombre real del proyecto | Lo asigna el propietario. No incluir connection string, branch ID ni credenciales. |
| `plan_as_displayed` | Nombre del plan tal como aparece en la cuenta al exportar | Captura la pantalla o export de Neon; no inferir límites desde una publicación antigua. |
| `compute_cu_hours` | Consumo de cómputo que Neon reporta para el mismo proyecto y bucket | Copiar el valor oficial y su unidad. No estimarlo con segundos de petición, cron o duración de consultas. La documentación de Neon define el cómputo mediante CU-horas; fuente consultada el 2026-12-06: [FAQ de Neon](https://neon.com/faqs). |
| `windows_ingested` | Ventanas que el servidor aceptó y persistió dentro del bucket | Agregado de solo lectura; registrar método o consulta usada en `notes`. No contar intentos fallidos como ingestados. |
| `ingest_payload_bytes` | Bytes del cuerpo de ingest aceptado en el mismo bucket | Usar una única frontera documentada (cuerpo HTTP recibido). Si esa medida no existe, dejar `null`; no sustituirla por filas o almacenamiento. |
| `freshness_*` | Diferencia entre fin de ventana del agente y visibilidad confirmada en nube | Definir `freshness = cloud_visible_at - window_end_at`; informar percentiles y cantidad de muestras. No mezclar con latencia de petición. |
| `clock_skew_bound_seconds` | Límite comprobado del desfase entre reloj del nodo y nube durante el período | Si no se midió o acotó, dejar `null`; la frescura se marca no verificada. |
| `raw_evidence_ref` | Referencia local a export o captura original | El material que identifique la cuenta queda fuera del repositorio, en almacenamiento restringido. En el repo se guarda solo el JSON agregado y anonimizado. |

Reglas adicionales:

- `period.start_utc` y `period.end_utc` delimitan intervalos semiabiertos `[inicio, fin)`; todos los buckets usan UTC y no se solapan.
- Para una primera línea base, se recomienda capturar siete días completos. Es una recomendación de muestreo, no una nueva puerta de producto; declarar el período real si es menor o mayor.
- Si una fuente no proporciona una métrica, usar `null` y explicar la carencia. No interpolar, extrapolar ni completar días faltantes con cero.
- Calcular `CU-h/1.000 ventanas = compute_cu_hours / windows_ingested × 1.000` solo cuando ambas medidas sean válidas y cubran exactamente el mismo período. Denominador cero o desconocido → `no_medido`.
- `CU-h/GiB` es opcional y solo se informa si `ingest_payload_bytes` procede de una medida consistente; documentar si se usa GB decimal o GiB binario.
- Antes de una comparación G2–G4, conservar el mismo rango de días y reportar cambios en tráfico, ventanas válidas, frescura, plan y configuración de compute. No cambiar cron ni sync durante G1.

## 2. Checklist previo del piloto OT pasivo

**Estado inicial de todos los puntos: pendiente.** Este checklist prepara la revisión; no inicia captura ni autoriza una intervención.

### 2.1 Autorización y alcance

- [ ] Autorización escrita y fechada del propietario de la red OT, con responsable de detener el piloto.
- [ ] Segmento, VLAN y activos incluidos descritos por alias; ubicación del SPAN/TAP y sentido de tráfico confirmado por el dueño de red.
- [ ] Ventana de inicio/fin, zona horaria, horario de operación y contacto de escalamiento acordados.
- [ ] Lista de tráfico y activos fuera de alcance; confirmar que no se permitirá escaneo, handshake, consulta activa ni respuesta del agente.
- [ ] Criterios de aborto aprobados por el dueño: pérdida de paquetes, aumento de carga, interrupción, interfaz equivocada, fuga de datos o cualquier tráfico originado por el sensor. Los umbrales operativos los define el propietario antes de iniciar.

### 2.2 Candidato y preflight

- [ ] SHA y versión exactos del candidato registrados; artefacto verificado con el procedimiento oficial antes de instalar.
- [ ] Interfaz de captura confirmada como SPAN/TAP; si el agente Windows la requiere, usar el identificador NPF/GUID, no el nombre amigable.
- [ ] Configuración OT, allowlist y clave HMAC revisadas localmente; OT desactivado o limitado al alcance aprobado.
- [ ] Respaldo verificado por SHA y ACL de respaldo comprobada antes de cualquier ciclo de servicio.
- [ ] `-DryRun` del script oficial revisado; ningún cambio real ejecutado como parte de esta preparación.
- [ ] Estado inicial registrado: versión instalada, `capture_status`, `packets_seen`, salud del spool y sincronización.

### 2.3 Etiquetado y evaluación independiente

- [ ] Congelar el protocolo de etiquetado antes de ver resultados del detector.
- [ ] Acordar y registrar umbrales de aceptación antes del piloto (máximo de FP por día-dispositivo, mínimo de recall y SLO de latencia). Sin umbrales previos, se reportan métricas sin declarar éxito o fracaso del detector.
- [ ] Definir unidad de evaluación: evento/ventana y activo pseudonimizado, con verdad de terreno respaldada por evidencia del dueño de red.
- [ ] Separar exposición positiva y negativa; mantener controles negativos sin anomalía y registrar su duración válida.
- [ ] Etiquetado realizado por una persona independiente del resultado del detector o revisado por el dueño de red; discrepancias quedan documentadas.
- [ ] Si no existe evidencia independiente para una etiqueta, clasificar la métrica afectada como `no_medida`; no inferir TP/FP por la salida del detector.
- [ ] Guardar evidencia cruda localmente y restringida. No subir PCAP, IP, MAC, hostname, PDU, valores/direcciones de registros ni setpoints.

### 2.4 Métricas que se reportarán

- **Precisión:** `TP / (TP + FP)`; si el denominador es cero, `no_medida`.
- **Recall:** `TP / (TP + FN)`; si el denominador es cero, `no_medida`.
- **FP por día-dispositivo:** `FP / (horas-dispositivo negativos válidos / 24)`; registrar el denominador exacto. Si es cero o desconocido, `no_medido`.
- **Latencia local:** `alert_local_at - event_at`; informar número de muestras, mediana y p95. Si el reloj nodo-evento no está acotado, marcar no verificada.
- **Latencia visible en nube:** `cloud_visible_at - event_at`; informar número de muestras, mediana y p95. Si el desfase nodo-nube no está acotado, marcar no verificada.
- Informar ventanas perdidas, cobertura de captura y eventos sin etiqueta. No convertir ausencia de observación en verdadero negativo.

### 2.5 Privacidad, seguridad y cierre

- [ ] Verificar que nube recibe solo datos permitidos de clase A/B y que `host_key` usa la clave OT independiente.
- [ ] Confirmar por revisión de evidencia que clase C no aparece en logs, snapshots, spool sincronizado, endpoints, informes ni material enviado a terceros.
- [ ] No incluir evidencia cruda ni IDs del dispositivo en el repositorio; guardar fuera del repo solo con acceso restringido y retención acordada.
- [ ] Al finalizar, comprobar `spool_flushed pending=<n>` y el estado de sync posterior al arranque según AGENTS.md §6.7.
- [ ] Registrar por separado hecho/no hecho/no verificado, SHA del candidato, período real, métodos, conteos y limitaciones.
- [ ] Revisar resultados con el dueño de red antes de decidir baseline, correlación, cambios de sync o ampliación de protocolo.

### 2.6 Formulario de autorización del dueño de red

Completar y firmar una copia **fuera del repositorio**, en ubicación con acceso restringido. No subir la copia firmada, nombres de personas, GUIDs, IPs, allowlist ni detalles internos del segmento al control de versiones.

```text
Referencia del piloto: ______________________________
Alias del segmento OT: ______________________________
Método autorizado: [ ] SPAN  [ ] TAP
Dirección observada: [ ] entrada  [ ] salida  [ ] ambas
Activos/zonas dentro del alcance (por alias): __________________________
Exclusiones explícitas: ________________________________________________
Fecha/hora de inicio UTC: ___________________________
Fecha/hora de fin UTC: ______________________________
Responsable del dueño de red / contacto de escalamiento: _______________
Responsable de detener el piloto: ______________________________________

Candidato (commit y versión): _________________________________________
SHA-256 del paquete candidato: _________________________________________
Interfaz NPF/GUID (solo en la copia restringida): ______________________
Allowlist revisada: [ ] sí  [ ] no
Clave HMAC OT disponible por fuente autorizada: [ ] sí  [ ] no
El formulario no debe contener la clave HMAC ni su valor.

Umbral máximo de FP por día-dispositivo: ______________________________
Umbral mínimo de recall (si hay positivos independientes): ____________
SLO p95 de latencia local: ____________________________________________
SLO p95 de latencia nube: _____________________________________________
Condiciones de aborto y rollback: _____________________________________

Confirmo que el alcance es solo observación pasiva SPAN/TAP; se prohíben
escaneo, handshake, consulta activa, respuesta y exportación de PCAP.

Dueño de red (firma y fecha): _________________________________________
Responsable operativo (firma y fecha): ________________________________
```

Una casilla vacía, un SHA distinto o un cambio de segmento/ventana invalida esta autorización para iniciar; debe emitirse una copia nueva fuera del repositorio.

## 3. Bloqueos para declarar hitos cerrados

- **G1** se cierra cuando el export está completo, las fuentes y el período son reproducibles, y las métricas no disponibles quedan explícitas como no medidas.
- **D** se cierra solo después de autorización y ejecución del piloto, verificaciones de seguridad y reporte de evidencia. Este documento por sí solo no lo cierra.
- **B** espera el umbral de datos aprobado del plan: al menos siete días y 100 ventanas válidas del piloto.
- **C** espera los gates sintéticos y los datos del piloto definidos en el plan vigente.
- **G2–G4** esperan G1 y una comparación normalizada. Ningún cambio de cadencia queda autorizado por este checklist.
