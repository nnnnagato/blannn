# blannn

Isla dinámica modular y ligera para Windows 10 / 11 / LTSC. Tres superficies pegadas a los bordes de la pantalla, con diseño minimalista y colores pastel:

- 🏝️ **Isla superior** (notch pegado arriba): música (título, carátula, progreso, play/pausa/siguiente/anterior, *seek*), volumen, estado de **Claude Code** en vivo, reloj y ajustes. Se expande con un resorte cuando dejas el cursor encima un instante.
- 🧭 **Barra de tareas inferior** (dock): apps fijadas y abiertas con su icono, punto de "en ejecución", ampliación al pasar el cursor, clic = abrir/enfocar, clic derecho = fijar / quitar / reordenar.
- 🔵 **Barra lateral de Claude** (borde derecho o izquierdo): un anillo por sesión con el contexto usado; al pasar el cursor muestra la sesión actual, los tokens o ambos (configurable).
- 🖥️ Cada superficie se puede mostrar en **todos los monitores o solo en los que elijas**.
- 🧩 **Módulos de usuario**: suelta un `.js` en `%APPDATA%\blannn\modules` y aparece una pestaña nueva. Ver [docs/MODULES.md](docs/MODULES.md).

La isla **nunca tapa nada** cuando está cerrada: en reposo los clics la atraviesan (por ejemplo, el botón "+" de las pestañas del navegador sigue funcionando) y solo captura el ratón cuando está abierta. Si aun así te estorba, muévela en Ajustes (alineación y desplazamiento).

Temas claro / oscuro / automático, acentos pastel y un efecto de cristal líquido (refracción SVG) en los controles.

## Requisitos

| | |
|---|---|
| Windows | **10 versión 1809 o posterior**, 11, y las ediciones **LTSC** basadas en ellas (10 LTSC 2019/2021, 11 LTSC 2024). Windows 10 LTSB 2016 / 1507 **no** tienen los controles multimedia que usa el módulo de música. |
| WebView2 | Viene en Windows 11 y en Windows 10 actualizado. En **LTSC sin Edge/WebView2** el instalador lo descarga (necesita internet la primera vez) — para equipos sin conexión usa `webviewInstallMode: offlineInstaller` en `src-tauri/tauri.conf.json`. |
| RAM | Objetivo: ≤ 400 MB en total (blannn + WebView2). Compruébalo con `scripts\measure-ram.ps1`. |

## Instalar (usuarios)

**Paso a paso para cualquier persona:**

1. Entra a la página de **Releases** del repositorio (https://github.com/nnnnagato/blannn/releases) y descarga `blannn_…_x64-setup.exe` de la última versión.
2. Haz doble clic. Si aparece *"Windows protegió su PC"* (el programa no está firmado): **Más información → Ejecutar de todas formas**.
3. El instalador no pide permisos de administrador y, si te falta WebView2 (Windows 10/LTSC viejo), lo instala solo (necesita internet esa vez).
4. Al terminar blannn se abre solo. Aparece la isla arriba en el centro y un icono en la bandeja (junto al reloj).
5. Para que arranque con Windows: clic derecho en el icono de la bandeja → **Iniciar con Windows**.
6. Ajustes (rueda en la isla o bandeja → Configuración): idioma, apariencia, módulos, ciudad del clima.

¿Sin instalar? Descarga el `.zip` portable, descomprímelo y ejecuta `blannn.exe`.

Descarga el instalador `.exe` (o el `.zip` portable) desde **Releases**. No necesita permisos de administrador. Como no está firmado, Windows SmartScreen puede avisar la primera vez: *Más información → Ejecutar de todas formas*.

**Desinstalar:** Configuración de Windows → Aplicaciones → blannn. Quita también el inicio automático.

Icono de la bandeja → clic izquierdo muestra/oculta todo; clic derecho: Configuración, **Iniciar con Windows**, Salir.

## Compilar (desarrolladores)

Necesitas [Node 20+](https://nodejs.org), [Rust](https://rustup.rs) y las *Build Tools de Visual Studio* (carga "Desarrollo para el escritorio con C++").

Antes de compilar, comprueba que tu equipo tiene todo (Node, Rust, compilador C++, WebView2, espacio):

```powershell
npm run doctor     # dice exactamente qué falta y cómo instalarlo
```

```powershell
npm install
npm run dev        # app real con recarga en caliente
npm run build      # instalador en src-tauri\target\release\bundle\nsis
npm run dev:web    # solo la interfaz en el navegador, con datos simulados
cargo test --manifest-path src-tauri/Cargo.toml
```

## Barra de tareas de Windows

Para que el dock y la barra lateral queden pegados al borde, activa en Windows: *Configuración → Personalización → Barra de tareas → Comportamientos → Ocultar automáticamente la barra de tareas*. Si la dejas visible, blannn coloca el dock justo encima de ella.

## Claude Code

Ajustes → pestaña **Claude** → *Instalar hooks*. blannn añade (con copia de seguridad `settings.json.blannn.bak`) hooks `http` en `~\.claude\settings.json` que envían los eventos a `127.0.0.1:47821`. Solo se tocan las entradas de blannn y puedes quitarlas con el mismo botón.

- Si blannn está cerrado, Claude Code mostrará un aviso de hook fallido (no bloquea nada). Activa *Iniciar con Windows* o quita los hooks.
- Pulsar `Esc` en Claude Code no dispara ningún hook: la sesión pasa a "en espera" sola tras 3 minutos sin señales.
- Los tokens y el contexto se leen del archivo de la conversación (`transcript`) que Claude Code indica en cada hook. Los límites de uso de 5 h / semanales **no** están disponibles localmente, por eso los anillos muestran el contexto usado.
- Solo se ve **Claude Code** (terminal/IDE). La app de chat de Claude no expone su progreso.

## Módulos incluidos

| Módulo | Qué hace |
|---|---|
| Música | Controla el reproductor activo (play, siguiente, barra de progreso). |
| Volumen | Volumen general; la rueda del mouse sobre la isla lo cambia. |
| Control | Wi‑Fi, Bluetooth, muesca, barra, volumen y brillo (brillo solo en monitores con DDC/CI). |
| Mezclador | Volumen y silencio por aplicación, y **cambio de salida de audio** (altavoces, monitor, auriculares…). |
| Dispositivos | Batería de dispositivos inalámbricos (auriculares, mouse, teclado, mandos). Solo los que Windows ve por Bluetooth; los que usan un receptor USB propietario (p. ej. Logitech Unifying) no la exponen. |
| Estado | Hora, fecha, clima (Open‑Meteo), CPU, RAM y batería. Solo consulta mientras está visible. |
| Claude | Sesiones y tokens de Claude Code. |
| Calendario / Reloj | Pomodoro y reloj. |

El clima se configura en **Ajustes → General → Clima** (buscas tu ciudad; no hace falta cuenta).
En la barra, los iconos fijados se reordenan arrastrándolos.

## Configuración

`%APPDATA%\blannn\config.json` (se edita desde Ajustes). Puerto de Claude Code: `claude_port` (requiere reiniciar).

## Licencia y créditos

[MIT](LICENSE). Hecho por nnnagato. Inspirado en la idea de [Bloom](https://github.com/little-systems/bloom); blannn está escrito desde cero y no contiene su código (Bloom es GPL-3.0).
