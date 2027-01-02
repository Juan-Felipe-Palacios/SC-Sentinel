# ADR-0042 — Registro OUI descargado en runtime en el nodo

**Fecha:** 2027-01-02 · **Estado:** Aceptada · **Relacionadas:** ADR-0015 (GeoLite2 runtime), ADR-0027, `AGENTS.md` §11 y §12, `docs/plans/plan-descubrimiento-dispositivos.md` v1.3

## Contexto

El descubrimiento de dispositivos usa el registro público de OUI de IEEE para
traducir prefijos MAC a fabricante del NIC (sin modelo ni tipo). Las lecturas
de terceros están enfrentadas y no son fuente primaria. Se leyó la fuente
oficial el **2027-01-02**:

- **Listado público y enlaces de descarga:**
  `https://standards.ieee.org/products-programs/regauth` (CSV UTF-8 de MA-L
  `/oui/oui.csv`, MA-M `/oui28/mam.csv`, MA-S `/oui36/oui36.csv`, IAB
  `/iab/iab.csv`, CID `/cid/cid.csv`; actualización aproximada cada 24 h).
- **Términos del sitio IEEE:** `https://www.ieee.org/about/help/site-terms-conditions.html`,
  leídos el 2027-01-02. §1: los materiales están protegidos por copyright y
  «any reproduction, distribution, replication, or retransmission of any
  information contained on these sites without the prior written consent of
  IEEE is strictly prohibited».

Lectura práctica: se permite descargar para uso propio, pero **no** se puede
redistribuir una copia empaquetada del registro. Esto no es asesoría legal;
documenta el riesgo y la decisión del propietario.

## Decisión

1. **Descarga en runtime en el nodo, nunca empaquetado.** El agente descarga el
   registro desde los endpoints oficiales de IEEE y lo guarda en su caché local
   (`discovery/oui.csv`, ruta configurable). El repositorio, el instalador y los
   assets de release **no incluyen** el archivo ni una copia derivada.
2. **Reutilizar el feed y el timer existentes** (`sc-agent/src/main.rs:1497-1540`)
   como segundo destino del refresco HTTPS, sin crear cliente ni intervalo
   nuevos. Sin variable `oui_refresh_hours`: el refresco OUI sigue el mismo ciclo
   que el feed existente.
3. **Integridad y límites:** verificación SHA-256 del archivo descargado,
   escritura atómica, conservación de la caché previa si el nuevo archivo es
   inválido, `ETag`/`If-None-Match`, y techo de tamaño de 8 MiB por archivo y 16
   MiB totales del conjunto. Fallo o archivo ausente ⇒ `oui_loaded = false` con
   aviso en `/status`; la UI muestra «sin datos de fabricante», nunca `unknown`
   como si fuera un hallazgo.
4. **Privacidad:** la consulta OUI es local sobre la MAC observada; no hay envío
   de MAC hacia IEEE ni a terceros. El fabricante se deriva en el nodo.
5. **MAC de administración local (U/L = 1):** no hay fabricante en el registro.
   Se reporta como «dirección de administración local», no como `unknown`.
6. **Atribución:** los términos vigentes al 2027-01-02 no exigen atribución para
   el uso local. Se registra la fuente en este ADR y en `docs/reference/data-model.md`.
   `THIRD_PARTY_NOTICES.md` y la página `/legal/third-party-notices` no cambian
   mientras no haya redistribución ni nueva obligación de atribución.
7. **Cambio de términos:** si IEEE publica términos nuevos o un permiso de
   redistribución, se reabre esta decisión con un ADR nuevo.

## Consecuencias

- El registro no viaja en el repositorio ni en los artefactos; la obligación de
  no redistribución se cumple por diseño.
- El agente necesita salida HTTPS al sitio de IEEE para cargar el fabricante; sin
  red, `oui_loaded = false` y el inventario conserva la MAC y el resto de campos.
- La implementación corresponde a las tareas 1.2, 2.3 y 2.4 del plan con su
  propio «dale»; este ADR no autoriza código.
