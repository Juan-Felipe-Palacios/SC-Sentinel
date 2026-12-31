// SC-Sentinel — notas públicas de release.
// Fuente: docs/release/changelog.md (entradas orientadas a usuario/operador).
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

export interface ReleaseGroup {
  added?: string[];
  changed?: string[];
  fixed?: string[];
  security?: string[];
}

export interface ReleaseNote {
  version: string;
  date: string;
  title: string;
  summary: string;
  highlight: string;
  groups: ReleaseGroup;
}

export const RELEASES: ReleaseNote[] = [
  {
    version: "0.1.19",
    date: "31 dic 2026",
    title: "GUI más liviana: menos repintado, bandeja confiable y auto-update completo",
    summary:
      "La GUI consulta el estado con un buzón de un solo slot, se repinta solo cuando cambia el estado y ya no usa reqwest. La bandeja oculta el icono al salir y restaura la ventana al mostrar, enrolar o hacer doble clic. Ajustes incorpora «Buscar actualización» y el auto-update reemplaza agente y GUI con rollback de ambos.",
    highlight:
      "Auto-update completo de agente y sc-gui.exe con respaldo y rollback; la GUI se cierra sola al programarse la actualización.",
    groups: {
      added: [
        "Botón «Buscar actualización» en Ajustes → Servicio y endpoint loopback POST /update-now.",
        "Ciclo de actualización manual aunque el auto-update periódico esté desactivado.",
        "Estado del update en /status (update_state, update_version y update_message).",
      ],
      changed: [
        "Poller de /status con buzón de un solo slot y descarte de respuestas obsoletas.",
        "Repintado solo ante cambios, con latido de 5 s visible y sin repintado cuando la ventana está minimizada.",
        "Sondeo del SCM cada 3 s en el hilo poller, «Refrescar» no bloqueante y caché de Stats y spool por huella.",
        "Cliente HTTP/1.1 propio sobre TcpStream; la GUI deja de enlazar reqwest.",
        "«Salir» oculta el icono de bandeja y termina el proceso; «Mostrar», «Enrolar…» y doble clic restauran la ventana.",
        "El auto-update reemplaza agente y sc-gui.exe con respaldo .bak y rollback de ambos; la GUI se cierra sola al programarse la actualización.",
        "Fijadas tray-icon = 0.15.2 y muda = 0.14.1; riesgo residual de la bandeja documentado en ADR-0017.",
      ],
      fixed: [
        "La GUI ya no queda bloqueada al refrescar ni repinta de forma fija cada 250 ms.",
        "La tarea de auto-update ya usa hora local de Windows y rutas derivadas de la instalación real y %ProgramData%.",
        "El mensaje de actualización informa cuando la versión instalada es más reciente que la publicada y la tarea programada se elimina aunque ya no exista.",
      ],
      security: [
        "El cliente HTTP de la GUI solo acepta http://, con timeout de 2 s y límites de 64 KB y 1 MB.",
      ],
    },
  },
  {
    version: "0.1.18",
    date: "28 dic 2026",
    title: "RBAC, PDF, tendencias, multi-dispositivo, SIEM, auto-update, reglas, planes, ML y OpenAPI",
    summary:
      "Release única con once mejoras: roles operator/admin, export PDF, canales Slack y Teams, tendencias diarias, vistas multi-dispositivo, cola SIEM, auto-update del agente, reglas de alerta configurables, retención configurable, anomalías con línea base local y contrato OpenAPI con visor.",
    highlight:
      "Una release con migraciones aditivas 0025–0030 y todas las banderas FEATURE_* apagadas por defecto.",
    groups: {
      added: [
        "RBAC con roles admin y operator y matriz de permisos por ruta.",
        "Exportación PDF en JavaScript puro con topes configurables.",
        "Canales Slack y Teams por device con deduplicación y reintentos.",
        "Tendencias diarias agregadas y selector de devices con vistas agregadas.",
        "Cola SIEM con allowlist, reintentos y backpressure.",
        "Auto-update opt-in del agente con verificación SHA-256, respaldo y rollback.",
        "Reglas de alerta configurables con DSL validado y motor de evaluación.",
        "Retención y topes de exportación configurables por entorno.",
        "Anomalías contra línea base local de 168 horas e interpretación de IA acotada.",
        "Enrutamiento de IA multi-proveedor con fallback automático, circuit breaker por modelo y presupuesto global de 48 s en análisis y chat.",
        "Contrato OpenAPI 3.1 y visor /docs/api solo para administración.",
      ],
      fixed: [
        "gemini-3.5-flash-lite como tercer respaldo de Gemini cuando los modelos Flash devuelven 429 o 503.",
      ],
      changed: [
        "Migraciones aditivas 0025 a 0030; retención de candidatos y comandos de línea base: 30 días.",
        "Nueva dependencia web yaml para el visor OpenAPI.",
      ],
      security: [
        "El contrato público no documenta el secreto de administración ni las rutas internas de device o cron.",
        "Las banderas FEATURE_* quedan apagadas por defecto; el rollback es bandera más versión anterior.",
      ],
    },
  },
  {
    version: "0.1.17",
    date: "13 dic 2026",
    title: "Actualización de Windows sin falso código 19",
    summary:
      "La actualización del agente pide un sync manual durante la verificación posterior al despliegue y, si el agente no lo admite, espera su intervalo real. El setup termina en 0 cuando el sync se confirma.",
    highlight:
      "La actualización 0.1.15 → 0.1.17 ya no se reporta como fallo cuando el agente sincroniza cada 15 minutos.",
    groups: {
      fixed: [
        "El despliegue dispara POST /sync-now cada 15 s y verifica sync_confirmed sin esperar al ciclo periódico.",
        "Si el agente no expone /sync-now, el tope se amplía al intervalo publicado en /status más 120 s.",
        "El aviso del código 19 y la tabla de códigos de salida describen la espera nueva.",
      ],
    },
  },
  {
    version: "0.1.16",
    date: "12 dic 2026",
    title: "Ingest por lotes, blacklist gestionada e instalador Linux",
    summary:
      "El agente envía hasta 10 ventanas por petición, la blacklist se administra desde el panel y Linux incorpora un instalador de un paso para colector y sensor. Suma alertas de seguridad por webhook desde la nube.",
    highlight:
      "Menos peticiones por sync, blacklist editable con estadísticas e instalación Linux en un comando.",
    groups: {
      added: [
        "Ingest por lotes: hasta 10 ventanas por petición, con resultado por ventana y dead-letter para las rechazadas.",
        "Disparo manual de sync con POST /sync-now en loopback y umbral de sync derivado del intervalo real.",
        "Alertas de seguridad por webhook desde la nube: fallos de autenticación, reenrolamiento y spool cerca del tope.",
        "Blacklist por URL con caché atómico, soporte CIDR y entradas gestionadas desde el panel con estadísticas.",
        "Instalador Linux de un paso (install-agent-linux.sh) para colector y sensor pasivo.",
        "Poda por edad (90 días) de la blacklist gestionada.",
      ],
      changed: [
        "El análisis de IA corre al terminar un lote de ingest; el cron externo queda como respaldo.",
        "Un solo cliente Neon y una sola consulta de dedup por petición de ingest.",
      ],
      fixed: [
        "El hash del lote usa la ventana cruda, el 413 se reintenta ventana por ventana y el umbral de sync no supera 24 h.",
        "El agente emite spool_flushed y termina al detenerse: la actualización 0.1.15 → 0.1.16 ya no requiere recuperación manual.",
      ],
      security: [
        "Las alertas por webhook no incluyen device id, IP, host ni MAC; la URL solo vive en el servidor.",
      ],
    },
  },
  {
    version: "0.1.15",
    date: "7 dic 2026",
    title: "OT operativo y drenaje del spool",
    summary:
      "Primera versión con observación OT pasiva en el agente instalable, banco sintético reproducible y corrección del techo de drenaje del sync.",
    highlight:
      "Regla ot_new_master de extremo a extremo, 12 escenarios sintéticos y sync que respeta Retry-After.",
    groups: {
      added: [
        "Regla ot_new_master de extremo a extremo: allowlist local, captura pasiva y alerta por spool/sync.",
        "CLI --derive-ot-host-key y sección [ot] opt-in con la clave en ot/.host-key.",
        "Página /ot con activos, protocolos, alertas abiertas y mapa observado.",
        "Indicadores OT en agent_health con la migración aditiva 0021.",
        "Banco sintético sc-bench con 12 escenarios y informe reproducible.",
      ],
      fixed: [
        "Esta versión sustituye a 0.1.13, cuyo tag no llegó a publicar artefactos: el build con captura live y el chequeo de licencias quedan corregidos.",
        "El ingest autentica antes del límite de IP: el device conserva 60 req/min con burst 30.",
        "El sync reintenta dentro del ciclo respetando Retry-After y recupera el atraso del spool.",
      ],
    },
  },
  {
    version: "0.1.12",
    date: "29 nov 2026",
    title: "Consolidación de la auditoría y versión coherente",
    summary:
      "Cierre de la auditoría completa: se refuerza la validación de la URL de ingest, se eliminan secretos de argv y logs, se omiten ventanas vacías y se alinea toda la documentación con la versión publicada.",
    highlight:
      "14 pares de triage, URL de ingest sin userinfo, sin token en argv y releases que nunca reemplazan assets.",
    groups: {
      added: [
        "Plantillas medium para port_scan, inbound_port_scan, volume_anomaly y parse_errors (14 pares en total).",
        "Test directo de fallbackExplanationFor y fixtures alineados con sc-detect.",
        "Gate de versiones ampliado a product-facts.ts, releases.ts, README.md y changelog.",
      ],
      changed: [
        "docs/roadmap.md registra el intervalo de sync vigente (15 min / mínimo 60 s).",
        "Índice de documentación, checklist de release y contratos con conteos reales.",
      ],
      fixed: [
        "ingest.url rechaza userinfo: http://localhost@evil.com/... no pasa el gate.",
        "Eliminados --api-key y el volcado de argv en service.rs.",
        "No se spolean ventanas vacías; /status conserva el historial.",
        "Payload de enrolamiento con ACL antes de escribir el token y borrado si falla UAC.",
        "verify-agent.ps1 reconoce GeoLite2 Country/ASN; enable-live-capture.ps1 reutiliza la interfaz del ImagePath.",
        "health.last_error saneado antes de persistir.",
        "release.yml falla si la release ya existe: no reemplaza assets.",
      ],
      security: [
        "El token de ingesta no viaja por argv ni queda en logs; el payload de enrolamiento se protege antes de contener secretos.",
      ],
    },
  },
  {
    version: "0.1.11",
    date: "29 nov 2026",
    title: "Contexto de triage y saneamiento de clase C",
    summary:
      "Cada alerta incorpora tres bloques deterministas —Qué pasó, Señal que la disparó y Qué hacer— generados en la nube, sin tocar la detección del agente. Se refuerza el límite de ingest contra datos de clase C.",
    highlight:
      "Explicaciones deterministas por regla y severidad, con la evidencia técnica colapsable y Trust Pages sin campos derivados.",
    groups: {
      added: [
        "Contexto de triage con 14 pares rule_id|severidad y fallback genérico (template_version=1).",
        "Glosario de triage en docs/operations/alert-lifecycle.md.",
      ],
      changed: [
        "La evidencia técnica queda en un bloque colapsable detrás de los tres bloques de texto.",
        "Notas de release y changelog actualizados con los correctivos de seguimiento.",
      ],
      fixed: [
        "Versión de ab_glyph_rasterizer restaurada a 0.1.10 en Cargo.lock.",
        "Sanitización de clase C en alertas OT, snapshot_json, host_key, ip_display, asn_org y last_error.",
        "redactTrustInsight usa allow-list y cubre IPv6, hostname y MAC.",
      ],
      security: [
        "verify-agent.ps1 ya no imprime credenciales en modo de prueba.",
      ],
    },
  },
  {
    version: "0.1.8",
    date: "18 nov 2026",
    title: "CSP con nonce, endurecimiento de seguridad y GUI Stage 0",
    summary:
      "La web publica endurece la política de seguridad (CSP con nonce por request, colector Report-Only y resolución anti-spoofing de IP de cliente) y la GUI de escritorio gana instrumentación Stage 0 y un gate de rendimiento sobre el spool.",
    highlight: "CSP con nonce por request y colector Report-Only (P1/P2) en el dashboard.",
    groups: {
      added: [
        "Colector CSP Report-Only (P2) para reportar violaciones sin bloquear.",
        "Instrumentación Stage 0 de sc-gui bajo la variable SC_GUI_STAGE0.",
        "Brief, anclaje y design draft de Stage 0 para la GUI (docs/sc-gui).",
      ],
      changed: [
        "CSP con nonce por request (P1) en lugar de una política estática.",
        "Resolución de la IP del cliente endurecida contra spoofing.",
        "Fallback de autenticación en desarrollo endurecido.",
        "Gate de relectura del spool cuando /status ya alimenta la vista (perf GUI).",
        "Alineación de las tarjetas KPI del dashboard y del diagrama de arquitectura.",
        "Restauración del componente Vercel Web Analytics.",
        "Restauración de la demo pública y del cron de IA en producción.",
        "Indicación del último tráfico cuando las ventanas están vacías.",
      ],
      fixed: [
        "Eliminada la referencia duplicada al script de Vercel Web Analytics.",
      ],
    },
  },
  {
    version: "0.1.7",
    date: "15 nov 2026",
    title: "Avisos de terceros y licencias completas",
    summary:
      "El paquete incorpora los avisos y las licencias de Sniffnet v1.5.1, y el código restaura la atribución de los módulos derivados.",
    highlight: "THIRD_PARTY_NOTICES.md y las licencias MIT/Apache-2.0 viajan dentro del ZIP.",
    groups: {
      added: [
        "Anexo A con los textos completos de MIT y Apache-2.0 de Sniffnet v1.5.1 en la página legal y en los avisos.",
        "El ZIP de Windows incluye THIRD_PARTY_NOTICES.md y licenses/ con ambos textos.",
      ],
      changed: [
        "Headers de copyright restaurados en parser.rs, flow.rs y geolite2.rs con el titular correcto.",
        "La página legal y THIRD_PARTY_NOTICES.md atribuyen Sniffnet y ya no afirman que no hay código de terceros.",
      ],
      fixed: [
        "verify-agent.ps1 valida los 14 ficheros del paquete, incluidas las licencias.",
        "El binario se publica sin rutas de compilación y con la captura live verificada.",
      ],
    },
  },
  {
    version: "0.1.6",
    date: "14 nov 2026",
    title: "GeoLite2 ASN y lectura de país más completa",
    summary:
      "El agente incorpora la base ASN de MaxMind y expone los sistemas autónomos dominantes en cada ventana, sin dejar de funcionar si la base no está disponible.",
    highlight: "ASN opcional en el snapshot y estado de carga separado para Country y ASN.",
    groups: {
      added: [
        "Soporte opcional de GeoLite2-ASN: top_asns en el snapshot.",
        "Flags geo_asn_loaded y geo_country_loaded en /status.",
        "La base ASN se carga de forma independiente; si falta, top_asns queda vacío sin impedir el arranque.",
      ],
      changed: [
        "WindowSnapshot y los contratos Zod/JSON aceptan top_asns como campo opcional.",
        "El paquete de Windows incluye GeoLite2-ASN y verifica su instalación junto con Country.",
      ],
    },
  },
  {
    version: "0.1.5",
    date: "13 nov 2026",
    title: "GUI de escritorio y paquete más verificable",
    summary:
      "El instalador de Windows incorpora sc-gui y las sumas SHA256 se calculan desde el binario compilado, no desde la copia temporal.",
    highlight: "GUI con bandeja, cuatro vistas y consumo de /status por loopback.",
    groups: {
      added: [
        "sc-gui.exe y abrir-gui.bat en el paquete de Windows.",
        "La GUI ofrece Estado, Stats, Enrolar y Ajustes, y se instala junto al servicio sin depender de él.",
        "El token de ingesta se pasa por entorno, nunca por argumentos del proceso.",
      ],
      changed: [
        "SHA256SUMS.txt se calcula desde el origen y el empaquetador aborta si la copia temporal difiere.",
        "El desinstalador borra la GUI antes del directorio, sin residuos.",
      ],
      fixed: [
        "El token deja de aparecer en el argv y en la cabecera del transcript de instalación.",
      ],
    },
  },
  {
    version: "0.1.4",
    date: "12 nov 2026",
    title: "Entrega de Linux alineada con la release",
    summary:
      "La guía incluida en el paquete de Linux apunta siempre a la versión publicada y el empaquetador corta si detecta versiones desalineadas.",
    highlight: "Menos riesgo de instalar un binario antiguo o roto.",
    groups: {
      added: [
        "check-doc-versions.ps1 como gate de coherencia entre runbooks, scripts y versión de Rust.",
      ],
      fixed: [
        "INSTALACION-LINUX.md se reescribe con la versión real del artefacto.",
        "El empaquetador aborta si un fichero de texto menciona otra versión.",
      ],
    },
  },
  {
    version: "0.1.3",
    date: "12 nov 2026",
    title: "Motor determinista local y agente Windows completo",
    summary:
      "La release de Windows se compila con captura live, incluye GeoLite2 Country, deja de filtrar rutas de compilación y suma el motor sc-detect antes del spool.",
    highlight: "Nueve reglas deterministas evaluadas localmente antes de persistir la ventana.",
    groups: {
      added: [
        "sc-detect: blacklist, escaneo de puertos saliente y entrante, DNS, volumen y salud del enlace.",
        "GeoLite2 Country en runtime, con SC_GEOIP_DB y fallback NoLookup.",
        "SHA256SUMS.txt con todos los ficheros del paquete.",
      ],
      changed: [
        "La release de Windows usa --features sc-capture/live y ya no publica un binario sin captura.",
        "El binario se compila con remap de rutas para no exponer la máquina de build.",
        "La release de Linux se mantiene como colector, sin enlazar libpcap.",
      ],
      fixed: [
        "Rutas relativas del config.toml resueltas contra el directorio del config.",
        "El fixture pcap y la base GeoLite2 ya no dependen de CARGO_MANIFEST_DIR.",
      ],
    },
  },
  {
    version: "0.1.2",
    date: "12 nov 2026",
    title: "Cierre de ventanas por tiempo",
    summary:
      "La ventana de métricas se cierra por tiempo aunque no llegue tráfico nuevo, evitando retrasos y pérdidas en redes con tráfico esporádico.",
    highlight: "Corrección del agregador con test de regresión.",
    groups: {
      fixed: [
        "WindowAggregator comprueba el límite de la ventana cada segundo.",
        "La última ventana con datos se persiste en el spool aunque el tráfico se detenga.",
      ],
    },
  },
  {
    version: "0.1.1",
    date: "11 nov 2026",
    title: "Instalación de un clic en Windows",
    summary:
      "Primer paquete operativo con binario, sumas SHA256, instalador y desinstalador para Windows, y guía de Linux reescrita.",
    highlight: "Instalador con UAC, enrolamiento y verificación de hash.",
    groups: {
      added: [
        "instalar-sc-sentinel.bat y desinstalar-sc-sentinel.bat.",
        "package-release.ps1 para Windows x64 y Linux x64.",
        "Workflow de release con artefactos y SHA256SUMS.",
      ],
      fixed: [
        "El instalador verifica el SHA256 antes de reemplazar el binario.",
        "SHA256SUMS.txt se escribe sin BOM para que sha256sum -c funcione en Linux.",
      ],
    },
  },
  {
    version: "0.1.0",
    date: "11 nov 2026",
    title: "Primer release funcional",
    summary:
      "Agente con captura y colector NetFlow/IPFIX, dashboard completo, IA multi-proveedor, exports, Trust Pages y servicio Windows.",
    highlight: "Base operativa de la versión 0.1.x.",
    groups: {
      added: [
        "Cadena IA Gemini → OpenRouter → Groq con fallback y presupuesto diario.",
        "Dashboard con overview, hosts, conexiones, alertas, evals, exports y Trust Pages.",
        "Chatbot con RAG agregado de 24 h, streaming SSE e historial.",
        "Colector NetFlow v5/v9 e IPFIX integrado en el agente.",
        "Servicio Windows SC-Sentinel-Agent con recovery y logging a archivo.",
      ],
      security: [
        "Rotación de tokens de device desde el dashboard.",
        "Aislamiento por device en RAG, historial y borrado.",
        "Contexto del chatbot saneado y validación de grounding.",
      ],
    },
  },
];
