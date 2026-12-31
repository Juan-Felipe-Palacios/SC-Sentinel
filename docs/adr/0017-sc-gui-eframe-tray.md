# ADR-0017 — `sc-gui`: eframe 0.27, bandeja y ciclo de vida de la ventana

- Estado: aceptada (2026-11-12)
- Contexto: M5 §19. GUI opcional, separada del servicio, que corre como usuario
  normal y no debe poder cerrar el agente por accidente.

## Decisiones

### 1. MSRV de `sc-gui`: 1.76 (el agente sigue en 1.75)

El workspace fija `rust-version = "1.75"`. `eframe` 0.27 (stack aprobado) exige
1.76, así que el crate declara su propio `rust-version = "1.76"` en lugar de
heredarlo. No se sube el MSRV del agente: `sc-gui` es un binario de escritorio
que se compila en el mismo pipeline de release, no una dependencia del daemon.

### 2. La [×] minimiza, "Salir" cierra

`eframe` permite interceptar el cierre del viewport. La política vive en
`actions::close_action(quitting)` (función pura, probada):

- `quitting == false` → `ViewportCommand::CancelClose` + `Minimized(true)`, con
  `with_taskbar(false)`: la ventana se minimiza sin botón en la barra de tareas
  y el icono sigue en la bandeja. (2026-12-08: `Visible(false)` hacía girar el
  loop de `winit` a ~1 núcleo; minimizar lo deja en 0,05 %.)
- `quitting == true` (solo desde el menú **Salir**) → se deja cerrar y el
  proceso termina con el `Drop` del `TrayIcon`, que retira el icono.

`ViewportBuilder::with_taskbar(false)` llega a `winit` y se aplica con
`ITaskbarList::DeleteTab`; el exstyle sigue mostrando `WS_EX_APPWINDOW`, que es
lo esperado y **no** indica que el botón siga en la barra.

Sin esa distinción, cerrar la ventana dejaba el icono huérfano en la bandeja de
Windows hasta reiniciar el explorador.

### 3. Bandeja: creación en el hilo principal y sondeo por frame

`tray-icon` crea una ventana oculta Win32; se instancia en `GuiApp::new`, es
decir en el hilo del bucle de eventos de `winit`, que es quien bombea sus
mensajes. Los eventos se consumen sin bloquear con `MenuEvent::receiver()` y
`TrayIconEvent::receiver()` en cada frame (`request_repaint_after(250 ms)`), así
que la GUI no se queda dormida esperando input del usuario.

El doble clic no existe como evento en `tray-icon` 0.15: se detecta comparando
dos `MouseButtonState::Up` del botón izquierdo dentro de 500 ms
(`actions::is_double_click`, probado). Un clic suelto no hace nada.

### 4. Icono generado en código, no un asset

`tray::icon_rgba` dibuja el disco de 32×32 píxeles (borde cian, relleno del
fondo oscuro) y sus overlays ámbar/rojo. Evita versionar binarios, permite
cambiar el color sin regenerar el `.ico` y se prueba con asserts sobre el
`Vec<u8>` RGBA.

### 5. Overlay derivado de hechos tipados

`actions::overlay_for(TrayFacts)` decide el color: rojo si el SCM no está en
RUNNING **o** el agente no responde; ámbar si la captura está degradada o el
spool supera 100 MB; normal en el resto. `capture_ok` lo calcula la capa que
tiene los datos (F3), porque en modo collector-only `capture_status` es
`disabled` y eso **no** es una degradación. `set_icon` solo se llama cuando el
overlay cambia: recrear el `HICON` en cada frame era un desperdicio.

### 6. El error de bandeja no es fatal

Si `TrayIconBuilder::build()` falla (shell sin explorer, sesión remota rara), la
GUI arranca igual con la ventana y avisa por `stderr`; se pierde la bandeja,
no la aplicación.

### 7. Globo nativo: icono temporal de ~10 s

Los avisos de estado salen como globo real del shell (`Shell_NotifyIconW` con
`NIF_INFO`), no como texto en la cabecera. Windows solo dibuja un globo asociado
a un icono registrado, y `tray-icon` 0.15 no expone ni el `hWnd` ni el `uID` con
los que registra el suyo, así que no hay forma de reutilizarlo desde fuera.

Por eso `tray_balloon` crea su propia ventana oculta (`HWND_MESSAGE`) con bomba
de mensajes en un hilo aparte, registra un icono temporal, muestra el globo y lo
retira a los 10 s: durante ese rato puede verse un segundo icono en el área de
notificación. Es el precio de no reescribir la bandeja.

**Limitación conocida**: si Windows tiene las notificaciones desactivadas o el
Asistente de concentración activo, el icono aparece y desaparece sin globo. No
es un fallo del código y no se puede detectar de forma fiable desde la app.

**Alternativa** si el icono temporal molesta: implementar la bandeja completa
sobre Win32 (registro propio, menú y `NIF_INFO` en el mismo `NOTIFYICONDATAW`),
perdiendo `tray-icon` y su menú multiplataforma.

### 8. Pin exacto de `tray-icon`/`muda` y riesgo residual de la bandeja

`sc-gui` fija `tray-icon = "=0.15.2"` y `muda = "=0.14.1"` en
`agent/crates/sc-gui/Cargo.toml`. El pin es deliberado: `tray.rs` depende de
internals que el crate no expone como API pública y que pueden cambiar sin
romper la compilación:

- Localiza la ventana oculta de la bandeja enumerando el PID propio y la clase
  Win32 `tray_icon_app` (`find_tray_hwnd`).
- «Salir» oculta el icono con `SendMessageW(hwnd, WM_USER_HIDE_TRAYICON, 0, 0)`
  usando el valor privado `WM_USER_HIDE_TRAYICON = 6006` de `tray-icon 0.15`,
  y luego llama a `std::process::exit(0)`.
- El resultado de `SendMessageW` **no se comprueba**; si la ventana no existe o
  el mensaje cambia, el icono puede quedar visible hasta que Explorer refresque
  la bandeja.
- `process::exit(0)` evita destructores (`Drop` del `TrayIcon`) y efectos de
  cierre de `eframe`/`winit`; por eso el icono se quita a mano antes de salir.
- Los handlers de `MenuEvent`/`TrayIconEvent` usan un `OnceCell` global del
  crate; solo se registran una vez.

Riesgo residual: una subida de `tray-icon` o `muda` puede romper «Salir» o la
restauración de la ventana sin error de compilación. Antes de cambiar cualquiera
de los dos pines hay que revisar el diff del crate y hacer una prueba manual en
Windows real: doble clic, «Mostrar», «Enrolar…», «Salir» (el icono desaparece
de inmediato) y cierre por actualización desde Ajustes. Esa prueba de bandeja
en Windows real sigue **pendiente**; las pruebas automáticas de `sc-gui` solo
cubren `actions`/`tray::icon_rgba` y no abren una bandeja real.

## Consecuencias

- La GUI no necesita privilegios; solo el enrolamiento (F4) pedirá UAC.
- Cerrar siempre deja el agente corriendo: el servicio es independiente del
  proceso de la GUI.
- Las licencias nuevas del árbol (`BSL-1.0`, `OFL-1.1`, `LicenseRef-UFL-1.0`,
  `MPL-2.0`, `Apache-2.0 WITH LLVM-exception`) están explícitas en `deny.toml`
  y atribuidas en `docs/legal/THIRD_PARTY_NOTICES.md`.
