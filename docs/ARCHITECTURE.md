# Arquitectura

```
┌────────────────────────── blannn.exe (Rust) ──────────────────────────┐
│ lib.rs        comandos IPC, bandeja, arranque                          │
│ overlay.rs    una ventana transparente por monitor + zonas de clic     │
│ apps.rs       ventanas abiertas, iconos (caché PNG), enfocar/lanzar    │
│ media.rs      SMTC (Spotify, YouTube…) en un hilo propio, sondeo 1 s   │
│ audio.rs      volumen maestro (WASAPI / MMDevice)                      │
│ bgapps.rs     apps con ventana (también en bandeja): listar y cerrar   │
│ devices.rs    salidas de audio (listar / cambiar predeterminada)       │
│ autostart.rs  HKCU\…\Run   ·   config.rs  %APPDATA%\blannn\config.json │
└──────────────┬─────────────────────────────────────────────────────────┘
               │ IPC (invoke + eventos)
┌──────────────▼───── WebView2 (una ventana por monitor) ────────────────┐
│ TypeScript sin framework: island.ts · dock.ts · settings-window.ts · módulos │
│ regions.ts declara dónde "existe" blannn; el resto deja pasar clics    │
└────────────────────────────────────────────────────────────────────────┘
```

## Decisiones

- **Ventana a pantalla completa, transparente y "atravesable".** Hay una por monitor donde haya algo que mostrar (altura − 1 px, para que Windows no la tome por una app a pantalla completa y para no tapar el borde donde aparece la barra de Windows auto-oculta). Nunca cambia de tamaño: la isla y el dock se animan con CSS dentro de ella.
- **Zonas (`overlay_regions`).** La interfaz declara rectángulos: *sólidos* (capturan clics y rueda) o *disparadores* (solo avisan de que el cursor está encima). Un hilo de Rust mide el cursor (16 ms cerca de una zona, 50–120 ms lejos) y activa/desactiva `set_ignore_cursor_events`; avisa a la interfaz con `blannn:over`. Así la isla cerrada es un disparador: si pasas de largo hacia el botón "+" del navegador, no pasa nada; solo se abre si el cursor se queda quieto `expand_delay_ms`.
- **Pantalla completa.** Cada segundo se consulta `SHQueryUserNotificationState`; con histéresis de dos lecturas se ocultan las ventanas (juegos, vídeo). Se puede desactivar.
- **Cero consultas en reposo.** Medios (1 s, solo emite si cambió), apps abiertas (1,5 s solo con el dock activo), resto por eventos. Los temporizadores de la interfaz solo corren con el panel visible.
- **Sin framework** (≈25 KB de JS comprimido): menos memoria y arranque instantáneo.
- **Sistema visual único.** Superficies negras y planas (sin cristal ni desenfoques: un WebView transparente no puede difuminar el escritorio y cuestan GPU), un solo borde o ninguno si la pieza está pegada a la pantalla, orejas cóncavas para fundirla con el borde y resortes (`--spring`, `--spring-soft`) para todo lo que se mueve. Solo se animan `transform`, `opacity` y el tamaño de la isla.
- **Escribir en campos de texto (`textfocus.ts` + `text_focus`).** Las ventanas nacen `focusable: false` para no robar el foco; al pulsar un `<input>` la interfaz pide a Rust activar la ventana (`set_focusable(true)` + `SetForegroundWindow` con `AttachThreadInput`) y al terminar la suelta y devuelve el foco a la app anterior.
- **Orden de las pestañas.** `module_order` en la configuración; `ui/reorder.ts` implementa el arrastre (resorte, sin librerías) y lo comparten la barra de pestañas y Ajustes > Módulos.
## Presupuesto de RAM (≤ 400 MB)

El grueso lo consumen los procesos de WebView2 (`msedgewebview2.exe`). Medidas aplicadas: un solo proceso de renderizado, sin extensiones/sincronización/actualizaciones de componentes, límite de heap de V8 de 48 MB, frontend sin dependencias, vistas ocultas sin animaciones activas. Además, `mem.rs` recorta el *working set* de blannn y de sus procesos WebView2 (`EmptyWorkingSet`) a los 10 s del arranque y cada 60 s: Windows recupera las páginas inactivas y se recargan solas si hacen falta. Los módulos solo consultan datos (mezclador, estado) mientras su pestaña está visible. Compilación con `opt-level = "s"`, LTO, `panic = "abort"` y símbolos eliminados. Mídelo siempre con `scripts/measure-ram.ps1`.
