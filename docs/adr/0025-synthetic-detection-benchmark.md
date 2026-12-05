# ADR-0025 — Banco sintético de detección reproducible

- **Estado**: aceptado el 2026-12-05. El formato de escenario, etiquetas, semillas,
  denominadores y reporte queda fijado; la forma de ejecución es el crate/binario
  `sc-bench` sin dependencias externas nuevas (decisión del propietario). Los umbrales
  de aceptación siguen siendo decisión del propietario.
- **Fecha**: 2026-12-05
- **Relacionadas**: ADR-0005 (IA por lotes; la IA no emite alertas), ADR-0022
  (invariante pasivo), ADR-0023 (techo de confianza OT: umbrales supuestos, no medidos)
- **Contexto de código**: `agent/crates/sc-core/src/types.rs:69` (`HostSignal`),
  `agent/crates/sc-core/src/types.rs:95` (`DetectionInput`),
  `agent/crates/sc-detect/src/lib.rs:36` (`DetectorConfig`),
  `agent/crates/sc-detect/src/lib.rs:90` (`detect`),
  `agent/crates/sc-detect/src/ot.rs` (`OtDetector::observe`),
  `agent/crates/sc-detect/src/blacklist.rs` (`Blacklist::from_lines`),
  `docs/reference/detection-rules.md`

## Contexto

Que una regla produzca una alerta no demuestra que detecte bien. Hoy el repositorio no
tiene ningún banco que ejecute las reglas contra casos con verdad conocida: los tests
existentes comprueban que cada regla dispara con una entrada construida a mano, pero no
miden falsos positivos sobre controles negativos ni comparan escenarios entre sí. Sin
esa medida, cualquier afirmación de precisión, recall o falsos positivos por día es una
estimación sin respaldo, y el piloto real (etapa D) no tendría contra qué contrastarse.

El motor actual permite construir el banco como datos:

- `detect(window, input, config)` (`sc-detect/src/lib.rs:90`) es una función pura sobre
  `Window`, `DetectionInput` y `DetectorConfig`; el mismo trío produce el mismo resultado.
- `OtDetector::observe(sequence, observations)` (`sc-detect/src/ot.rs`) mantiene estado de
  anti-storm por clave y ventana, así que reutilizar una instancia entre escenarios
  suprime alertas y falsea el resultado.
- Están implementadas cinco reglas IT (`blacklist_hit`, `port_scan`, `inbound_port_scan`,
  `dns_tunneling`, `volume_anomaly`), las cuatro operativas de salud y `ot_new_master`
  contra la allowlist de F1. **No** están implementadas `ot_write_outside_hours` ni
  `ot_it_zone_crossing`: el encabezado de `sc-detect/src/ot.rs` las difiere a F1.5/F2.
- `Blacklist` y `Allowlist` se cargan desde líneas en memoria (`from_lines`), lo que
  permite fijar la configuración de cada escenario sin tocar archivos del sistema.

## Decisión 1 — El escenario es un dato versionado

Cada escenario es un archivo JSON propio bajo `agent/crates/sc-bench/fixtures/`
(el directorio que fija la decisión de ejecución), con estos campos:

| Campo | Tipo | Regla |
|---|---|---|
| `scenario_id` | string | kebab-case, único; empieza por el `rule_id` |
| `rule_id` | string | id exacto del contrato de alertas; uno por escenario |
| `kind` | `"ventana"` \| `"secuencia"` | una sola ventana, o varias en orden para latencia y anti-storm |
| `seed` | u64 | semilla de cualquier dato generado; obligatoria aunque el escenario sea fijo |
| `window` | objeto | `Window` del contrato interno (`id`, `start`, `end`, `duration_ms`, `sequence`); la duración declarada sale de `duration_ms` |
| `config` | objeto | `DetectorConfig` y `OtConfig` **completos y explícitos**, sin defaults implícitos |
| `input` | objeto | `hosts`, `ports` y `health` (`DetectionInput`), u `observations` con su `sequence` |
| `expected` | objeto | `alerts_required` y `alerts_forbidden`, por `rule_id` |
| `label` | `"positivo"` \| `"negativo"` \| `"calibracion"` | verdad de terreno escrita a mano |
| `rationale` | string | por qué ese caso es positivo o negativo, en una frase |

Razones:

1. **La configuración va dentro del escenario.** Un cambio en `DetectorConfig::default`
   o en la allowlist no puede alterar el resultado de un informe anterior sin que el
   diff del fixture lo muestre.
2. **El caso es revisable sin ejecutar código.** La etiqueta y el motivo se leen en el
   archivo; no se derivan de la salida del detector.
3. **Los dos tipos cubren lo que el motor hace hoy.** `ventana` evalúa `detect`; `secuencia`
   evalúa `OtDetector` con una instancia nueva y `sequence` creciente, que es la única
   forma de medir anti-storm y latencia sin contaminar escenarios.

Los fixtures usan exclusivamente direcciones de documentación (RFC 5737: 192.0.2.0/24,
198.51.100.0/24, 203.0.113.0/24) y `host_key` sintéticos. No se derivan de capturas
reales ni de datasets de terceros (AGENTS §10.5).

## Decisión 2 — Etiquetas y controles negativos

| Regla | Definición |
|---|---|
| Positivo | el escenario exige al menos una alerta de su `rule_id` (`alerts_required`) |
| Negativo | el escenario prohíbe cualquier alerta de su `rule_id` (`alerts_forbidden`) |
| Control | cada positivo lleva un negativo de la misma regla que difiere en **una sola** hoja de `input`, con la misma semilla, la misma configuración y la misma duración de ventana |

- El control negativo es obligatorio. Un escenario sin control no entra en los agregados;
  se reporta como `no_medido`.
- La dimensión que cambia se escribe en `rationale` (por ejemplo, «mismo volumen, 19
  puertos en lugar de 20»), para que el resultado sea atribuible a la condición de la regla
  y no al tamaño del caso.
- La semilla y la duración de ventana del control son iguales a las del positivo. Si
  cambian, el par también varía en generación o exposición y deja de ser atribuible a una
  sola dimensión; un test compara `input` y `config` de cada par y exige un único cambio.
- Una alerta de **otra** regla en un control negativo no se cuenta como falso positivo de
  la regla evaluada: se registra aparte como `cross_rule_noise` y se informa. Ocultarla
  convertiría el banco en una prueba de una sola regla disfrazada de prueba del motor.
- Las etiquetas son constantes escritas en el fixture. Un test comprueba que ningún
  fixture se genera a partir de `detect`, de modo que el banco no pueda «pasar» por
  construcción.

## Decisión 3 — Semillas y reproducibilidad

- `seed` es obligatoria y se registra en el reporte. Si el escenario no genera datos, la
  semilla igual se escribe (constante documentada) para que el reporte sea homogéneo.
- El generador no consulta reloj de pared, `hostname`, entorno ni aleatoriedad del sistema.
  Solo la semilla del escenario.
- **Criterio de reproducibilidad:** dos ejecuciones con el mismo `code_rev`, la misma
  semilla y la misma configuración producen el mismo JSON salvo `metadata.generated_at` y
  `metadata.duration_ms`. La comparación se hace sobre el resto del documento.
- `code_rev` es el SHA corto de git; si no está disponible, se escribe `"unknown"` y el
  reporte queda marcado como `comparable: false`, porque no se puede afirmar qué código lo
  produjo.

## Decisión 4 — Denominadores y métricas

| Métrica | Fórmula | Si el denominador es 0 |
|---|---|---|
| TP / FP / FN / TN | conteo por escenario y por regla | — (un conteo puede ser 0) |
| Precisión | `TP / (TP + FP)` con `TP`/`FN` del positivo y `FP`/`TN` del control | `"no_medida"` |
| Recall | `TP / (TP + FN)` del par positivo/control | `"no_medida"` |
| FP por día | `FP / exposicion_dias` | `"no_medida"` |
| Latencia | índice de la primera alerta − índice de la ventana de inyección (`kind: "secuencia"`) | `"no_medida"` en `ventana` o si no hay alerta |

- `exposicion_dias = ventanas_negativas × duración declarada de la ventana / 86400`. Se usa la duración
  **declarada** en el escenario, no el tiempo de pared de la ejecución: un banco de 30
  ventanas de 30 s no expone 30 s de tráfico normal.
- Las métricas de un par usan los conteos de sus dos escenarios: `TP`/`FN` del positivo y
  `FP`/`TN` del control negativo. Un falso positivo del control baja la precisión; no se
  descarta por estar en otra fila. En el reporte la precisión y el recall aparecen en la
  fila positiva, porque el control no tiene verdaderos positivos propios; los conteos
  TP/FP/FN/TN siguen siendo por escenario.
- La latencia solo existe con varias ventanas. En un escenario `ventana` no hay índice de
  inyección contra el cual restar, así que se reporta `"no_medida"` en lugar de un cero que
  parecería una medición.
- `"no_medida"` nunca se sustituye por 0 ni por 1, y no entra en los promedios. En
  particular, un `0/0` de precisión no se convierte en cero para igualar denominadores.
- La precisión macro y el recall macro pueden cubrir conjuntos distintos de reglas. Un par
  medido aporta siempre recall, porque su positivo declara al menos una alerta exigida
  (`TP + FN ≥ 1`), y aporta precisión solo si algo se alertó (`TP + FP > 0`). El reporte
  declara en `aggregates.macro_precision_rules` y `aggregates.macro_recall_rules` las
  reglas que entraron en cada promedio; el Markdown muestra la cobertura (`n/m reglas`) y
  nombra las que quedaron sin precisión medida. Dos promedios con cobertura distinta no se
  leen como comparables.
- Los agregados son promedio macro **solo sobre reglas medidas**. Una regla sin escenario
  válido se lista aparte; no baja el promedio como si hubiera fallado.
- El umbral de aceptación (qué precisión o qué FP/día se considera suficiente) **no** lo
  fija este ADR: lo decide el propietario antes de interpretar los resultados.

## Decisión 5 — Formato de reporte

Dos artefactos por ejecución, con los mismos números:

- JSON máquina-legible, esquema `version: 1`:

```json
{
  "version": 1,
  "benchmark": "sc-detect-synthetic",
  "metadata": {
    "generated_at": "2026-12-05T12:00:00Z",
    "duration_ms": 42,
    "code_rev": "51d61d6",
    "crate_version": "0.1.12",
    "comparable": true,
    "env": { "os": "windows", "arch": "x86_64" }
  },
  "scenarios": [
    {
      "scenario_id": "port-scan-positivo",
      "rule_id": "port_scan",
      "kind": "ventana",
      "seed": 20261205,
      "window_seconds": 30,
      "has_control": false,
      "outcome": "correcto",
      "tp": 1, "fp": 0, "fn": 0, "tn": 0,
      "precision": null,
      "recall": null,
      "false_positives_per_day": null,
      "latency_windows": null,
      "cross_rule_noise": []
    }
  ],
  "aggregates": {
    "rules_measured": [],
    "rules_without_control": ["port_scan"],
    "rules_not_implemented": ["ot_it_zone_crossing", "ot_write_outside_hours"],
    "macro_precision_rules": [],
    "macro_recall_rules": [],
    "macro_precision": null,
    "macro_recall": null
  },
  "disclaimers": ["Evidencia sintética; no mide eficacia en tráfico real."]
}
```

- Markdown por ejecución, con la misma tabla por escenario, el agregado, la semilla y la
  versión de código, y el aviso «Evidencia sintética; no mide eficacia en tráfico real.»
  en la cabecera.
- `outcome` admite `correcto`, `incorrecto` y `no_medido`; `no_implementado` como
  `outcome` se agrega con el primer escenario OT. Mientras tanto, las reglas ausentes del
  motor se declaran en `aggregates.rules_not_implemented` y no cuentan como cobertura.
  No existe un valor «pasa»: aprobar un umbral es una decisión del propietario, no un
  veredicto del banco.
- Ubicación: `docs/OT/benchmarks/AAAA-MM-DD-<rev7>-<seed>.json` y `.md`. Con varios
  escenarios en la misma ejecución el nombre usa el conteo (`-<n>esc`) y cada semilla
  queda registrada por escenario. **No se sobrescribe** un informe: si el nombre existe,
  la ejecución aborta con error y exige otro nombre o semilla. Así un resultado incómodo
  no se puede reemplazar en silencio.

## Decisión 6 — Límites de interpretación

- El banco es **evidencia sintética**. No mide eficacia en tráfico real, ni tasas de
  acierto del producto, ni falsos positivos por día de una red concreta.
- Los casos usados para **calibrar** un umbral se etiquetan `calibracion` y quedan fuera
  de los agregados de validación. Ajustar un umbral con los mismos casos que luego se
  reportan como prueba es circularidad, no medición.
- Cambiar un umbral o una regla invalida la comparación con informes anteriores: el
  reporte nuevo lo dice y no se presenta como continuidad.
- Las reglas no implementadas se reportan `no_implementado`. No se cuentan como cero
  falsos negativos ni como cobertura completa.
- El banco no sustituye al piloto (etapa D): sus resultados no se publican como
  «detección validada».

## Escenarios declarados y estado real del código

| `scenario_id` | `rule_id` | Estado hoy | Positivo | Control negativo |
|---|---|---|---|---|
| `port-scan-positivo` | `port_scan` | implementado | 20 puertos dst, 20 conexiones, ≤3/puerto | mismo volumen, 19 puertos |
| `inbound-scan-positivo` | `inbound_port_scan` | implementado | 20 puertos locales, 20 conexiones, ≤3/puerto | mismo volumen, 19 puertos |
| `dns-tunnel-positivo` | `dns_tunneling` | implementado | 100 consultas, 64 KiB, 100 B promedio | 99 consultas |
| `volume-positivo` | `volume_anomaly` | implementado | 100 MiB en la ventana | 99 MiB |
| `blacklist-positivo` | `blacklist_hit` | implementado | destino en `Blacklist::from_lines` | mismo tráfico, destino fuera de la lista |
| `ot-new-master-positivo` | `ot_new_master` | implementado (F1) | maestro `confirmed` fuera de la allowlist | mismo par dentro de la allowlist |
| `ot-write-hours-positivo` | `ot_write_outside_hours` | **no implementado** (F1.5/F2) | — | — |
| `ot-zone-crossing-positivo` | `ot_it_zone_crossing` | **no implementado** (F1.5/F2) | — | — |

Los cinco pares IT existen como fixtures en `agent/crates/sc-bench/fixtures/` desde A3
(2026-12-05). Los dos últimos no tienen fixture: el reporte los declara en
`aggregates.rules_not_implemented`, de modo que una regla ausente no se lea como cobertura
completa. Este ADR no adelanta su implementación ni cambia el plan M6, que las difiere a
F1.5/F2.

## Forma de ejecución (aceptada)

| Criterio | Módulo de tests en `sc-detect` | Crate/binario `sc-bench` |
|---|---|---|
| Piezas nuevas | ninguna | crate, `Cargo.toml` y target |
| Informe fuera del harness | requiere un test que escriba archivos | natural: comando con `--out` |
| Repetición por terceros | `cargo test` con filtro | binario publicado o `cargo run -p sc-bench` |
| Aislamiento del harness | comparte `#[cfg(test)]` y utilidades | superficie propia, sin tocar tests |
| Dependencias | ninguna adicional | ninguna adicional si usa `sc-core`/`sc-detect` |
| Mantenimiento | menor | mayor, pero acotado a un crate |

**Decisión del propietario (2026-12-05):** crate/binario `sc-bench` en el workspace,
sin dependencias externas nuevas. Depende de `sc-core` y `sc-detect`, y de `serde`,
`serde_json` y `chrono` del workspace, ya presentes en `Cargo.lock`. Da un comando
repetible con salida a archivo, que es lo que el reporte necesita, y no mezcla el banco
con el harness de tests unitarios. La alternativa de módulo de tests quedó descartada.

**Alcance de A2 (esqueleto):** escenarios `kind: "ventana"` con la configuración del
detector y la blacklist, y un fixture por escenario. `kind: "secuencia"` y la
configuración OT (`OtConfig`, allowlist) se agregan con el primer escenario OT, porque
recién ahí hacen falta; hasta entonces el runner rechaza `secuencia` con un error
explícito.

**Alcance de A3 (2026-12-05):** los cinco pares positivo/control de las reglas IT
(`port_scan`, `inbound_port_scan`, `dns_tunneling`, `volume_anomaly`, `blacklist_hit`),
cada control con la misma semilla y duración que su positivo y diferenciado en una sola
hoja de entrada, verificado por test. Las dos reglas OT sin implementar se declaran en
`aggregates.rules_not_implemented`. `kind: "secuencia"`, la configuración OT y el
`outcome` `no_implementado` siguen pendientes con el primer escenario OT.

## Consecuencias

- El proyecto gana una medida reproducible y comparable de sus reglas, con controles
  negativos explícitos y sin afirmar eficacia real.
- Aparece un componente que mantener: fixtures, runner y reportes. El costo es acotado y
  no toca la ruta caliente del agente.
- Los umbrales quedan visibles en los fixtures: cambiarlos será un diff deliberado, no un
  efecto colateral de un default.
- Los informes se acumulan en `docs/OT/benchmarks/`; su retención y tamaño deberán revisarse
  cuando existan varios (hoy no hay ninguno).

## Lo que este ADR no decide

- **No** valida escenarios con varios positivos o controles por regla: el
  validador agrupa por `rule_id` y suma los conteos (`TP`/`FN` de los positivos,
  `FP`/`TN` de los controles). El emparejamiento 1:1 positivo-control es un
  supuesto del banco, no una propiedad verificada. Un banco con pares
  múltiples por regla queda fuera del alcance de esta versión.
- **No** exige identidad de ventanas más allá de su duración: la comparación
  de atribuibilidad (`cada_par_difiere_en_una_sola_dimension`) verifica semilla,
  duración de ventana, configuración e `input`, pero no los demás campos de
  `Window` (`id`, `start`, `end`, `sequence`). Los escenarios personalizados son
  responsables de mantener esos campos consistentes entre positivo y control.
- **No** fija umbrales de aceptación ni declara que una regla «pasa».
- **No** autoriza A2 ni A3, ni escribe el runner ni los fixtures: solo fija su formato.
- **No** implementa `ot_write_outside_hours` ni `ot_it_zone_crossing`, ni adelanta F1.5/F2.
- **No** mide tráfico real ni sustituye al piloto de la etapa D.
- **No** cubre fuzzing (`cargo fuzz` sigue siendo decisión del propietario) ni benchmarks
  de rendimiento del colector.
- **No** cambia reglas, umbrales, contrato de alertas ni la ruta de detección del agente.
- **No** asigna números de ADR a sFlow ni a topología; esa numeración se decide al abrir
  cada una de esas etapas.

## Referencias

- `design_draft.md` (plan general, etapas A–G)
- `docs/OT/plan-implementacion.md` §6 (gates abiertos de M6)
- `docs/reference/detection-rules.md`
- `agent/crates/sc-detect/src/lib.rs`, `agent/crates/sc-detect/src/ot.rs`
- RFC 5737 — IPv4 Address Blocks Reserved for Documentation
