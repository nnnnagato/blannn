<p align="center"><img src="assets/logo-light.png" alt="blannn" width="128"></p>

# blannn

Isla dinámica modular para Windows, diseñada para consumir la mínima memoria posible.

blannn reúne en el borde de la pantalla los controles que se usan decenas de veces al día: reproductor multimedia, lanzador de aplicaciones, historial del portapapeles, mezclador de volumen por aplicación, cierre rápido de programas, estado del sistema y una barra de tareas propia. Todo vive en una superficie discreta que se expande solo cuando se necesita y se retira cuando no.

## El problema

Windows reparte estas tareas entre piezas que no encajan bien entre sí:

- **Aplicaciones que no se cierran.** Spotify, Discord, Steam y muchas otras siguen ejecutándose al cerrar su ventana: se ocultan en la bandeja del sistema, desaparecen de la barra de tareas y continúan ocupando memoria. La única salida habitual es abrir el Administrador de tareas.
- **Un volumen que no distingue de dónde viene el sonido.** El control del sistema modifica el volumen general. Bajar un vídeo de YouTube también baja la música de otra aplicación.
- **Controles dispersos.** Multimedia, volumen, salida de audio, Wi-Fi o Bluetooth están repartidos entre el flyout de la barra, Configuración y el panel de sonido.
- **Herramientas pesadas.** Las alternativas de escritorio con estas funciones suelen apoyarse en un runtime completo y mantienen cientos de megabytes en memoria de forma permanente.

## Qué hace

| Módulo | Función |
|---|---|
| Música | Controla el reproductor activo (Spotify, navegador, reproductores locales). El deslizador de volumen actúa sobre la aplicación que emite el sonido, no sobre el volumen general. |
| Control | Wi-Fi, Bluetooth, brillo (monitores con DDC/CI) y volumen general. |
| Mezclador | Volumen y silencio por aplicación, y cambio de dispositivo de salida de audio. |
| Lanzador | Busca cualquier programa del menú Inicio y lo abre con Enter; el botón *Anclar* lo deja fijo en la barra de tareas. |
| Portapapeles | Historial de lo copiado, listo para volver a pegar. |
| Cerrar apps | Lista las aplicaciones abiertas, incluidas las que solo están en la bandeja, y las cierra con una confirmación. |
| Estado | Hora, fecha, CPU, RAM y batería. |
| Calendario y reloj | Calendario mensual y temporizador Pomodoro. |

Además de la isla superior, blannn incluye una barra de tareas inferior (aplicaciones fijadas y abiertas, con ampliación al pasar el cursor y reordenación por arrastre) y un orden de pestañas libre: se arrastran en la propia isla o desde Ajustes > Módulos. Cada superficie puede mostrarse en todos los monitores o solo en los que se elijan. La isla recuerda su posición por monitor (arriba, izquierda o derecha en cada pantalla) y, si se prefiere, puede usar la misma en todas. Admite temas claro, oscuro o automático.

Ajustes se abre desde la propia isla: la ventana nace con su forma y se estira, y al cerrarla vuelve a ella.

La isla cerrada no interfiere con nada: en reposo los clics la atraviesan y solo captura el ratón cuando está abierta.

## Enfoque en el consumo de recursos

La memoria es el criterio principal de diseño:

- Interfaz en TypeScript sin framework; el JavaScript comprimido ocupa unas decenas de kilobytes.
- Un único proceso de renderizado de WebView2, sin extensiones, sincronización ni actualizaciones de componentes, y heap de V8 limitado.
- Ningún módulo consulta datos mientras su pestaña no está visible; no hay sondeos en reposo.
- Animaciones basadas solo en `transform` y `opacity`, y detenidas cuando la ventana no se ve.
- El proceso recorta periódicamente su working set y el de sus procesos WebView2.
- Compilación con `opt-level = "s"`, LTO y símbolos eliminados.

El objetivo es no superar los 400 MB en total (blannn y WebView2). Se comprueba con `scripts\measure-ram.ps1`.

## Requisitos

| | |
|---|---|
| Windows | 10 versión 1809 o posterior, 11 y las ediciones LTSC basadas en ellas (10 LTSC 2019/2021, 11 LTSC 2024). |
| WebView2 | Incluido en Windows 11 y en Windows 10 actualizado. En LTSC sin Edge, el instalador lo descarga (requiere internet la primera vez). |

## Instalación

1. Descarga `blannn_..._x64-setup.exe` (o el `.zip` portable) desde la página de [Releases](https://github.com/nnnnagato/blannn/releases).
2. Ejecútalo. No requiere permisos de administrador. Como el instalador no está firmado, SmartScreen puede avisar: *Más información > Ejecutar de todas formas*.
3. blannn se abre al terminar y aparece un icono en la bandeja. Para que arranque con Windows: clic derecho en el icono > *Iniciar con Windows*.

Para desinstalar: Configuración de Windows > Aplicaciones > blannn.

## Uso

- **Isla:** deja el cursor encima unos instantes para expandirla; cambia de módulo con las pestañas o la rueda del ratón.
- **Cerrar apps:** pulsa el botón de la aplicación y vuelve a pulsarlo para confirmar. Se finalizan todos sus procesos, igual que *Finalizar tarea*; el trabajo sin guardar se pierde.
- **Bandeja:** clic izquierdo muestra u oculta todo; clic derecho abre Configuración, el inicio con Windows y Salir.
- **Barra de tareas de Windows:** para que el dock quede pegado al borde, activa *Ocultar automáticamente la barra de tareas*. Si permanece visible, blannn coloca el dock justo encima.

La configuración se guarda en `%APPDATA%\blannn\config.json` y se edita desde Ajustes. Los módulos propios se añaden dejando un `.js` en `%APPDATA%\blannn\modules` (ver [docs/MODULES.md](docs/MODULES.md)).

## Compilación

Requisitos: [Node 20+](https://nodejs.org), [Rust](https://rustup.rs) y las Build Tools de Visual Studio con la carga de trabajo de C++.

```powershell
npm run doctor     # comprueba el entorno e indica qué falta
npm install
npm run dev        # aplicación real con recarga en caliente
npm run dev:web    # solo la interfaz en el navegador, con datos simulados
npm run build      # instalador en target\release\bundle\nsis
cargo test --manifest-path src-tauri/Cargo.toml
```

La arquitectura se describe en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) y el proceso de publicación en [docs/PUBLICAR.md](docs/PUBLICAR.md).
