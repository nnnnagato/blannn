//! Ventanas "overlay": una ventana transparente, siempre visible y sin foco
//! por cada monitor donde haya algo que mostrar (isla, barra de tareas, lateral).
//!
//! Para que la ventana **nunca estorbe** (p. ej. al hacer clic en el botón "+"
//! de las pestañas del navegador), está en modo "los clics la atraviesan" y
//! solo captura el ratón mientras el cursor está sobre una *zona sólida* que
//! la interfaz declara (`overlay_regions`). Un hilo mide la posición del cursor
//! y avisa a la interfaz de qué zona está debajo (`blannn:over`).

use crate::config::Config;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
};

/// Zona interactiva, en píxeles lógicos relativos a la ventana.
#[derive(Deserialize, Clone, Debug, PartialEq)]
pub struct Region {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// `true`: captura clics/rueda. `false`: solo avisa de que el cursor está encima.
    pub solid: bool,
}

#[derive(Clone, Debug)]
pub struct Overlay {
    pub label: String,
    pub monitor: String,
    pub primary: bool,
    /// Esquina superior izquierda (px físicos) y tamaño de la ventana.
    pub pos: (i32, i32),
    pub size: (u32, u32),
    pub scale: f64,
    /// Márgenes del área de trabajo (barra de Windows): izquierda, arriba, derecha, abajo (px lógicos).
    pub insets: [f64; 4],
    pub regions: Vec<Region>,
    pub ignoring: bool,
    pub over: Option<String>,
    pub captured: bool,
}

#[derive(Default)]
pub struct Overlays {
    pub list: Vec<Overlay>,
    pub user_hidden: bool,
    pub fs_hidden: bool,
    /// Monitor (posición física) con la app a pantalla completa; `None` + `fs_hidden` = todos.
    pub fs_pos: Option<(i32, i32)>,
}

#[derive(Default)]
pub struct OverlayState(pub Mutex<Overlays>);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayInfo {
    pub label: String,
    pub monitor: String,
    pub index: usize,
    pub primary: bool,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
    pub insets: [f64; 4],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: String,
    pub label: String,
    pub primary: bool,
    pub width: u32,
    pub height: u32,
}

// ───────────────────────── lógica pura (con pruebas) ─────────────────────────

/// ¿Aparece algo en este monitor según la configuración?
pub fn wanted(cfg: &Config, id: &str) -> bool {
    let sel = |list: &[String]| list.is_empty() || list.iter().any(|m| m == id);
    (cfg.island.enabled && sel(&cfg.island.monitors))
        || (cfg.dock.enabled && (cfg.dock.replace_taskbar || sel(&cfg.dock.monitors)))
}

/// Qué hacer con el cursor en `cursor` (px físicos de pantalla):
/// devuelve `(ignorar_clics, zona_bajo_el_cursor)`.
pub fn decide(o: &Overlay, cursor: (f64, f64)) -> (bool, Option<String>) {
    let scale = if o.scale > 0.0 { o.scale } else { 1.0 };
    let lx = (cursor.0 - o.pos.0 as f64) / scale;
    let ly = (cursor.1 - o.pos.1 as f64) / scale;
    // +1 px lógico abajo: la ventana mide 1 px menos que el monitor y el cursor pegado al borde inferior
    // cae justo en esa última fila.
    let inside = lx >= 0.0 && ly >= 0.0 && lx < o.size.0 as f64 / scale && ly < o.size.1 as f64 / scale + 1.0;
    let keep = o.captured; // arrastrando: no soltar el ratón aunque salga de la zona
    if !inside {
        return (!keep, None);
    }
    let mut trigger: Option<String> = None;
    for r in o.regions.iter().rev().filter(|r| !is_zone(r)) {
        if lx >= r.x && lx < r.x + r.w && ly >= r.y && ly < r.y + r.h {
            if r.solid {
                return (false, Some(r.id.clone()));
            }
            if trigger.is_none() {
                trigger = Some(r.id.clone());
            }
        }
    }
    (!keep, trigger)
}

/// Las zonas `zone-*` solo sirven para detectar ventanas debajo; no capturan ni avisan del cursor.
fn is_zone(r: &Region) -> bool {
    r.id.starts_with("zone-")
}

/// ¿Debe estar oculta esta ventana (el usuario la ocultó o hay algo a pantalla completa en su monitor)?
fn overlay_hidden(g: &Overlays, o: &Overlay) -> bool {
    g.user_hidden || (g.fs_hidden && g.fs_pos.map_or(true, |p| p == o.pos))
}

fn near_any_region(o: &Overlay, cursor: (f64, f64)) -> bool {
    let scale = if o.scale > 0.0 { o.scale } else { 1.0 };
    let lx = (cursor.0 - o.pos.0 as f64) / scale;
    let ly = (cursor.1 - o.pos.1 as f64) / scale;
    o.regions.iter().filter(|r| !is_zone(r)).any(|r| {
        lx >= r.x - 60.0 && lx < r.x + r.w + 60.0 && ly >= r.y - 60.0 && ly < r.y + r.h + 60.0
    })
}

/// Ventanas overlay con su monitor completo, para reservar la franja del dock (AppBar).
pub fn shell_bars(app: &AppHandle) -> Vec<crate::shell::Bar> {
    let state = app.state::<OverlayState>();
    let list = lock(&state.0).list.clone();
    list.iter()
        .filter_map(|o| {
            let win = app.get_webview_window(&o.label)?;
            #[cfg(windows)]
            let hwnd = win.hwnd().ok()?.0 as isize;
            #[cfg(not(windows))]
            let hwnd = {
                let _ = &win;
                0isize
            };
            Some(crate::shell::Bar {
                hwnd,
                left: o.pos.0,
                right: o.pos.0 + o.size.0 as i32,
                // La ventana mide 1 px menos que el monitor (ver `sync`).
                bottom: o.pos.1 + o.size.1 as i32 + 1,
                reserve: (crate::shell::DOCK_RESERVE * o.scale).round() as i32,
            })
        })
        .collect()
}

// ───────────────────────── monitores ─────────────────────────

struct Mon {
    id: String,
    primary: bool,
    pos: (i32, i32),
    size: (u32, u32),
    work: (i32, i32, u32, u32),
    scale: f64,
}

fn read_monitors(app: &AppHandle) -> Result<Vec<Mon>, String> {
    let primary_pos = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));
    let list = app.available_monitors().map_err(|e| e.to_string())?;
    Ok(list
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let p = m.position();
            let s = m.size();
            let w = m.work_area();
            Mon {
                id: m
                    .name()
                    .filter(|n| !n.is_empty())
                    .cloned()
                    .unwrap_or_else(|| format!("monitor-{}", i + 1)),
                primary: primary_pos == Some((p.x, p.y)),
                pos: (p.x, p.y),
                size: (s.width, s.height),
                work: (w.position.x, w.position.y, w.size.width, w.size.height),
                scale: m.scale_factor(),
            }
        })
        .collect())
}

pub fn monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    read_monitors(app)
        .unwrap_or_default()
        .iter()
        .enumerate()
        .map(|(i, m)| MonitorInfo {
            id: m.id.clone(),
            label: format!(
                "Monitor {} · {}×{}{}",
                i + 1,
                m.size.0,
                m.size.1,
                if m.primary { " (principal)" } else { "" }
            ),
            primary: m.primary,
            width: m.size.0,
            height: m.size.1,
        })
        .collect()
}

fn signature(mons: &[Mon]) -> String {
    mons.iter()
        .map(|m| {
            format!(
                "{}:{:?}:{:?}:{:?}:{}",
                m.id, m.pos, m.size, m.work, m.scale
            )
        })
        .collect::<Vec<_>>()
        .join("|")
}

fn label_for(k: usize) -> String {
    if k == 0 {
        "main".into()
    } else {
        format!("ov{k}")
    }
}

// ───────────────────────── sincronización de ventanas ─────────────────────────

/// Coloca y dimensiona una ventana overlay en su monitor.
///
/// Con monitores de distinta escala (DPI), Windows reescala la ventana al cruzar de uno a otro,
/// así que primero se mueve, luego se dimensiona y se comprueba el resultado real (reintentando).
fn place(win: &tauri::WebviewWindow, pos: (i32, i32), size: (u32, u32), monitor: &str) {
    for attempt in 0..4 {
        let _ = win.set_position(PhysicalPosition::new(pos.0, pos.1));
        let _ = win.set_size(PhysicalSize::new(size.0, size.1));
        let ok = match (win.outer_position(), win.outer_size()) {
            (Ok(p), Ok(s)) => (p.x, p.y) == pos && (s.width, s.height) == size,
            _ => true, // no se pudo medir: no insistas
        };
        if ok {
            if attempt > 0 {
                crate::log_line(&format!("[overlay] {monitor}: colocada tras {} intentos", attempt + 1));
            }
            return;
        }
    }
    let real = (win.outer_position().ok(), win.outer_size().ok());
    crate::log_line(&format!("[overlay] {monitor}: no se pudo ajustar a {pos:?} {size:?}; real = {real:?}"));
}

/// Crea, coloca y destruye las ventanas para que coincidan con la configuración.
pub fn sync(app: &AppHandle, cfg: &Config) -> Result<(), String> {
    let mons = read_monitors(app)?;
    crate::log_line(&format!(
        "[overlay] monitores: {}",
        mons.iter()
            .map(|m| format!("{} pos={:?} size={:?} escala={} principal={}", m.id, m.pos, m.size, m.scale, m.primary))
            .collect::<Vec<_>>()
            .join(" | ")
    ));
    let targets: Vec<&Mon> = mons.iter().filter(|m| wanted(cfg, &m.id)).collect();
    let state = app.state::<OverlayState>();

    let mut list: Vec<Overlay> = Vec::new();
    for (k, m) in targets.iter().enumerate() {
        let label = label_for(k);
        let win = match app.get_webview_window(&label) {
            Some(w) => w,
            None => {
                let mut wc = app
                    .config()
                    .app
                    .windows
                    .first()
                    .cloned()
                    .ok_or("falta la ventana base en tauri.conf.json")?;
                wc.label = label.clone();
                wc.url = WebviewUrl::App("index.html".into());
                WebviewWindowBuilder::from_config(app, &wc)
                    .map_err(|e| e.to_string())?
                    .build()
                    .map_err(|e| e.to_string())?
            }
        };
        // Un píxel menos de alto: así Windows no la toma por una app a pantalla completa.
        let (pw, ph) = (m.size.0.max(2), m.size.1.saturating_sub(1).max(2));
        place(&win, m.pos, (pw, ph), &m.id);
        crate::log_line(&format!("[overlay] {label} -> {} (visible={:?})", m.id, win.is_visible().ok()));
        let _ = win.set_always_on_top(true);
        let _ = win.set_skip_taskbar(true);
        let _ = win.set_ignore_cursor_events(true);

        let sc = m.scale.max(0.5);
        let insets = [
            (m.work.0 - m.pos.0) as f64 / sc,
            (m.work.1 - m.pos.1) as f64 / sc,
            ((m.pos.0 + m.size.0 as i32) - (m.work.0 + m.work.2 as i32)) as f64 / sc,
            ((m.pos.1 + m.size.1 as i32) - (m.work.1 + m.work.3 as i32)) as f64 / sc,
        ]
        .map(|v| v.max(0.0));
        let old = lock(&state.0)
            .list
            .iter()
            .find(|o| o.label == label && o.monitor == m.id)
            .cloned();
        list.push(Overlay {
            label,
            monitor: m.id.clone(),
            primary: m.primary,
            pos: m.pos,
            size: (pw, ph),
            scale: sc,
            insets,
            regions: old.map(|o| o.regions).unwrap_or_default(),
            ignoring: true,
            over: None,
            captured: false,
        });
    }

    // Ventanas sobrantes: se destruyen (la principal solo se oculta).
    for k in list.len()..8 {
        let label = label_for(k);
        if let Some(w) = app.get_webview_window(&label) {
            if k == 0 {
                let _ = w.hide();
            } else {
                let _ = w.destroy();
            }
        }
    }

    lock(&state.0).list = list;
    apply_visibility(app);
    let _ = app.emit("blannn:overlays-changed", ());
    Ok(())
}

/// Muestra u oculta todas las ventanas según el estado (usuario / pantalla completa).
pub fn apply_visibility(app: &AppHandle) {
    let state = app.state::<OverlayState>();
    let plan: Vec<(String, bool)> = {
        let g = lock(&state.0);
        g.list.iter().map(|o| (o.label.clone(), overlay_hidden(&g, o))).collect()
    };
    for (label, hide) in plan {
        let Some(w) = app.get_webview_window(&label) else { continue };
        if hide {
            // Primero la interfaz se desvanece (`blannn:vis` = false); la ventana se oculta cuando acaba.
            let _ = app.emit_to(label.as_str(), "blannn:vis", false);
            let app2 = app.clone();
            let _ = std::thread::Builder::new().name("blannn-fade".into()).spawn(move || {
                std::thread::sleep(Duration::from_millis(600));
                let still_hidden = {
                    let state = app2.state::<OverlayState>();
                    let g = lock(&state.0);
                    g.list.iter().find(|o| o.label == label).is_some_and(|o| overlay_hidden(&g, o))
                };
                if still_hidden {
                    if let Some(w) = app2.get_webview_window(&label) {
                        let _ = w.hide();
                    }
                }
            });
        } else {
            let _ = w.show();
            let app2 = app.clone();
            let _ = std::thread::Builder::new().name("blannn-fade".into()).spawn(move || {
                std::thread::sleep(Duration::from_millis(60));
                let _ = app2.emit_to(label.as_str(), "blannn:vis", true);
            });
        }
    }
}

pub fn toggle_user_hidden(app: &AppHandle) {
    let now = lock(&app.state::<OverlayState>().0).user_hidden;
    set_user_hidden(app, !now);
}

pub fn set_user_hidden(app: &AppHandle, hidden: bool) {
    lock(&app.state::<OverlayState>().0).user_hidden = hidden;
    apply_visibility(app);
}

pub fn info_for(app: &AppHandle, label: &str) -> Option<OverlayInfo> {
    let state = app.state::<OverlayState>();
    let g = lock(&state.0);
    g.list.iter().enumerate().find(|(_, o)| o.label == label).map(|(i, o)| OverlayInfo {
        label: o.label.clone(),
        monitor: o.monitor.clone(),
        index: i,
        primary: o.primary,
        width: o.size.0 as f64 / o.scale,
        height: o.size.1 as f64 / o.scale,
        scale: o.scale,
        insets: o.insets,
    })
}

pub fn set_regions(app: &AppHandle, label: &str, regions: Vec<Region>) {
    let state = app.state::<OverlayState>();
    let mut g = lock(&state.0);
    if let Some(o) = g.list.iter_mut().find(|o| o.label == label) {
        o.regions = regions.into_iter().take(64).collect();
    }
}

pub fn set_captured(app: &AppHandle, label: &str, on: bool) {
    let state = app.state::<OverlayState>();
    let mut g = lock(&state.0);
    if let Some(o) = g.list.iter_mut().find(|o| o.label == label) {
        o.captured = on;
    }
}

/// Da o quita el foco de teclado a una ventana de blannn.
///
/// Las ventanas nacen sin foco (`focusable: false`) para no robárselo a lo que el usuario esté haciendo,
/// pero un campo de texto necesita que Windows las active. Se activan solo mientras se escribe y vuelven a
/// ser "no activables" al terminar.
pub fn text_focus(window: &tauri::WebviewWindow, on: bool) {
    if !on {
        #[cfg(windows)]
        give_back(window);
        let _ = window.set_focusable(false);
        return;
    }
    let _ = window.set_focusable(true);
    let _ = window.set_focus();
    #[cfg(windows)]
    force_foreground(window);
    // El foco de la ventana no basta: hay que dárselo también al contenido web para que reciba las teclas.
    let _ = tauri::Webview::set_focus(window.as_ref());
}

/// Ventana que tenía el foco antes de empezar a escribir (para devolvérselo al terminar).
#[cfg(windows)]
static PREV_FOREGROUND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

/// `SetForegroundWindow` solo funciona si el proceso tiene "derecho" a tomar el primer plano; adjuntar la cola de
/// entrada al hilo que lo tiene es el truco habitual para conseguirlo tras un clic del usuario.
#[cfg(windows)]
fn force_foreground(window: &tauri::WebviewWindow) {
    use std::sync::atomic::Ordering;
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow};
    let Ok(hwnd) = window.hwnd() else { return };
    unsafe {
        let fg = GetForegroundWindow();
        if fg == hwnd {
            return;
        }
        PREV_FOREGROUND.store(fg.0 as isize, Ordering::Relaxed);
        let me = GetCurrentThreadId();
        let other = GetWindowThreadProcessId(fg, None);
        let attach = other != 0 && other != me && AttachThreadInput(me, other, true).as_bool();
        let _ = SetForegroundWindow(hwnd);
        if attach {
            let _ = AttachThreadInput(me, other, false);
        }
    }
}

/// Al terminar de escribir, el foco vuelve a la app que lo tenía (si blannn aún lo conserva).
#[cfg(windows)]
fn give_back(window: &tauri::WebviewWindow) {
    use std::sync::atomic::Ordering;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, IsWindow, SetForegroundWindow};
    let prev = PREV_FOREGROUND.swap(0, Ordering::Relaxed);
    let Ok(me) = window.hwnd() else { return };
    if prev == 0 {
        return;
    }
    unsafe {
        let prev = HWND(prev as *mut core::ffi::c_void);
        if GetForegroundWindow() == me && IsWindow(Some(prev)).as_bool() {
            let _ = SetForegroundWindow(prev);
        }
    }
}

// ───────────────────────── hilos de fondo ─────────────────────────

/// Mide el cursor y decide, por ventana, si captura el ratón.
pub fn start_poller(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("blannn-cursor".into())
        .spawn(move || loop {
            let mut sleep_ms = 120;
            if let Ok(c) = app.cursor_position() {
                let cursor = (c.x, c.y);
                let mut ignore_changes: Vec<(String, bool)> = Vec::new();
                let mut over_changes: Vec<(String, Option<String>)> = Vec::new();
                {
                    let state = app.state::<OverlayState>();
                    let mut g = lock(&state.0);
                    {
                        sleep_ms = 50;
                        let (uh, fh, fp) = (g.user_hidden, g.fs_hidden, g.fs_pos);
                        for o in g.list.iter_mut() {
                            if uh || (fh && fp.map_or(true, |p| p == o.pos)) {
                                continue;
                            }
                            let (ignore, over) = decide(o, cursor);
                            if near_any_region(o, cursor) {
                                sleep_ms = 16;
                            }
                            if ignore != o.ignoring {
                                o.ignoring = ignore;
                                ignore_changes.push((o.label.clone(), ignore));
                            }
                            if over != o.over {
                                o.over = over.clone();
                                over_changes.push((o.label.clone(), over));
                            }
                        }
                    }
                }
                for (label, ignore) in ignore_changes {
                    if let Some(w) = app.get_webview_window(&label) {
                        let _ = w.set_ignore_cursor_events(ignore);
                    }
                }
                for (label, over) in over_changes {
                    let _ = app.emit_to(label.as_str(), "blannn:over", over);
                }
            }
            std::thread::sleep(Duration::from_millis(sleep_ms));
        });
}

/// `None` = nada a pantalla completa; `Some(Some(pos))` = en el monitor que empieza en `pos`;
/// `Some(None)` = pantalla completa exclusiva / presentación (se oculta todo).
type Fs = Option<Option<(i32, i32)>>;

#[cfg(windows)]
fn fullscreen_state() -> Fs {
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONULL};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, GWL_EXSTYLE, GWL_STYLE,
        WS_CAPTION, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Foundation::RECT;

    unsafe {
        // Pantalla completa exclusiva (juegos) o modo presentación: se oculta todo.
        if let Ok(st) = SHQueryUserNotificationState() {
            if st == QUNS_RUNNING_D3D_FULL_SCREEN || st == QUNS_PRESENTATION_MODE {
                return Some(None);
            }
        }
        // Ventana en primer plano sin borde que cubre todo su monitor (vídeo en pantalla completa,
        // F11 del navegador, juegos sin bordes). Una ventana maximizada normal tiene barra de título.
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == GetCurrentProcessId() {
            return None;
        }
        let mut cls = [0u16; 64];
        let n = GetClassNameW(hwnd, &mut cls).max(0) as usize;
        let class = String::from_utf16_lossy(&cls[..n.min(64)]);
        if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
            return None;
        }
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        if style & WS_CAPTION.0 == WS_CAPTION.0 {
            return None;
        }
        // Ventanas de superposición (NVIDIA, Xbox Game Bar, UI del sistema) no son "pantalla completa".
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if ex & (WS_EX_TRANSPARENT.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0 | WS_EX_LAYERED.0) != 0 {
            return None;
        }
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut std::ffi::c_void, 4);
        if cloaked != 0 {
            return None;
        }
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return None;
        }
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL);
        if mon.is_invalid() {
            return None;
        }
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() {
            return None;
        }
        let m = mi.rcMonitor;
        if r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom {
            return Some(Some((m.left, m.top)));
        }
        None
    }
}

#[cfg(not(windows))]
fn fullscreen_state() -> Fs {
    None
}

/// Vigila (cada segundo) si hay una app a pantalla completa y si cambiaron los monitores.
pub fn start_watcher(
    app: AppHandle,
    hide_on_fullscreen: std::sync::Arc<dyn Fn() -> bool + Send + Sync>,
    resync: std::sync::Arc<dyn Fn() + Send + Sync>,
) {
    let _ = std::thread::Builder::new()
        .name("blannn-watch".into())
        .spawn(move || {
            let mut last_sig = read_monitors(&app).map(|m| signature(&m)).unwrap_or_default();
            let mut fs_streak = 0i32;
            let mut ticks = 0u32;
            loop {
                std::thread::sleep(Duration::from_millis(500));
                ticks += 1;
                // Monitores / área de trabajo (p. ej. la barra de Windows se oculta o aparece): cada segundo.
                if ticks % 2 == 0 {
                    if let Ok(m) = read_monitors(&app) {
                        let sig = signature(&m);
                        if sig != last_sig {
                            last_sig = sig;
                            resync();
                        }
                    }
                }
                // Pantalla completa, con histéresis de dos lecturas (~1 s).
                let seen = if hide_on_fullscreen() { fullscreen_state() } else { None };
                fs_streak = if seen.is_some() { (fs_streak + 1).min(2) } else { (fs_streak - 1).max(-2) };
                let state = app.state::<OverlayState>();
                let (cur_hidden, cur_pos) = {
                    let g = lock(&state.0);
                    (g.fs_hidden, g.fs_pos)
                };
                let (next_hidden, next_pos) = if fs_streak >= 2 {
                    (true, seen.flatten())
                } else if fs_streak <= -2 {
                    (false, None)
                } else {
                    (cur_hidden, cur_pos)
                };
                if next_hidden != cur_hidden || (next_hidden && next_pos != cur_pos) {
                    crate::log_line(&format!("[pantalla completa] oculto={next_hidden} monitor={next_pos:?}"));
                    {
                        let mut g = lock(&state.0);
                        g.fs_hidden = next_hidden;
                        g.fs_pos = next_pos;
                    }
                    apply_visibility(&app);
                }
            }
        });
}


// ───────────────────────── ocultado inteligente ─────────────────────────

/// Rectángulos (px físicos de pantalla) de las ventanas "reales" visibles: sin minimizar, sin el
/// escritorio ni las barras del shell, sin las de blannn.
#[cfg(windows)]
fn window_rects() -> Vec<(i32, i32, i32, i32)> {
    use std::ffi::c_void;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowLongW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE,
        WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    struct Acc {
        me: u32,
        out: Vec<(i32, i32, i32, i32)>,
    }

    unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
        // SAFETY: `lparam` apunta al `Acc` que `window_rects` mantiene vivo durante la llamada.
        let acc = unsafe { &mut *(lparam.0 as *mut Acc) };
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return BOOL(1);
            }
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            if ex & (WS_EX_NOACTIVATE.0 | WS_EX_TRANSPARENT.0) != 0 || (ex & WS_EX_TOOLWINDOW.0 != 0 && ex & WS_EX_APPWINDOW.0 == 0) {
                return BOOL(1);
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == acc.me {
                return BOOL(1);
            }
            let mut cls = [0u16; 64];
            let n = GetClassNameW(hwnd, &mut cls).max(0) as usize;
            let class = String::from_utf16_lossy(&cls[..n.min(64)]);
            if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
                return BOOL(1);
            }
            let mut cloaked = 0u32;
            let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut c_void, 4);
            if cloaked != 0 {
                return BOOL(1);
            }
            let mut r = RECT::default();
            if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut RECT as *mut c_void, std::mem::size_of::<RECT>() as u32).is_err() {
                return BOOL(1);
            }
            if r.right - r.left > 40 && r.bottom - r.top > 20 {
                acc.out.push((r.left, r.top, r.right, r.bottom));
            }
        }
        BOOL(1)
    }

    let mut acc = Acc { me: unsafe { GetCurrentProcessId() }, out: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut acc as *mut Acc as isize));
    }
    acc.out
}

#[cfg(not(windows))]
fn window_rects() -> Vec<(i32, i32, i32, i32)> {
    Vec::new()
}

/// ¿Toca alguna ventana la zona `z` (px lógicos de la ventana overlay `o`)?
fn zone_busy(o: &Overlay, z: &Region, rects: &[(i32, i32, i32, i32)]) -> bool {
    let s = if o.scale > 0.0 { o.scale } else { 1.0 };
    let zl = o.pos.0 as f64 + z.x * s;
    let zt = o.pos.1 as f64 + z.y * s;
    let (zr, zb) = (zl + z.w * s, zt + z.h * s);
    rects
        .iter()
        .any(|&(l, t, r, b)| (l as f64) < zr && (r as f64) > zl && (t as f64) < zb && (b as f64) > zt)
}

/// Cada ~250 ms mira si hay ventanas debajo de la zona de reposo del dock / de la isla y avisa
/// a cada monitor con `zones:busy` `{dock, island}`. Sin zonas registradas casi no hace nada.
pub fn start_zones(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("blannn-zones".into())
        .spawn(move || {
            use std::collections::HashMap;
            // Última lectura enviada y rachas de "libre" (histéresis para no parpadear al arrastrar ventanas).
            let mut sent: HashMap<String, (bool, bool)> = HashMap::new();
            let mut free: HashMap<String, (u8, u8)> = HashMap::new();
            loop {
                let jobs: Vec<(String, Option<Region>, Option<Region>)> = {
                    let state = app.state::<OverlayState>();
                    let g = lock(&state.0);
                    g.list
                        .iter()
                        .filter(|o| !overlay_hidden(&g, o))
                        .map(|o| {
                            let find = |id: &str| o.regions.iter().find(|r| r.id == id).cloned();
                            (o.label.clone(), find("zone-dock"), find("zone-island"))
                        })
                        .filter(|(_, d, i)| d.is_some() || i.is_some())
                        .collect()
                };
                if jobs.is_empty() {
                    sent.clear();
                    free.clear();
                    std::thread::sleep(Duration::from_millis(700));
                    continue;
                }
                let rects = window_rects();
                for (label, dz, iz) in jobs {
                    let (busy_d, busy_i) = {
                        let state = app.state::<OverlayState>();
                        let g = lock(&state.0);
                        match g.list.iter().find(|o| o.label == label) {
                            Some(o) => (
                                dz.as_ref().is_some_and(|z| zone_busy(o, z, &rects)),
                                iz.as_ref().is_some_and(|z| zone_busy(o, z, &rects)),
                            ),
                            None => continue,
                        }
                    };
                    let prev = sent.get(&label).copied().unwrap_or((false, false));
                    let f = free.entry(label.clone()).or_insert((0, 0));
                    // Ocupado se aplica al instante; libre tras 2 lecturas seguidas (~0,5 s).
                    let step = |busy: bool, was: bool, n: &mut u8| -> bool {
                        if busy {
                            *n = 0;
                            true
                        } else if was {
                            *n = n.saturating_add(1);
                            *n < 2
                        } else {
                            false
                        }
                    };
                    let next = (step(busy_d, prev.0, &mut f.0), step(busy_i, prev.1, &mut f.1));
                    if next != prev {
                        sent.insert(label.clone(), next);
                        let _ = app.emit_to(label.as_str(), "zones:busy", serde_json::json!({ "dock": next.0, "island": next.1 }));
                    }
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn region(id: &str, x: f64, y: f64, w: f64, h: f64, solid: bool) -> Region {
        Region { id: id.into(), x, y, w, h, solid }
    }

    fn overlay(regions: Vec<Region>) -> Overlay {
        Overlay {
            label: "main".into(),
            monitor: "M".into(),
            primary: true,
            pos: (1920, 0),
            size: (3840, 2159), // 2x
            scale: 2.0,
            insets: [0.0; 4],
            regions,
            ignoring: true,
            over: None,
            captured: false,
        }
    }

    #[test]
    fn zona_solida_captura_y_disparador_no() {
        let o = overlay(vec![
            region("isla", 800.0, 0.0, 300.0, 40.0, false),
            region("isla-abierta", 700.0, 0.0, 500.0, 200.0, true),
        ]);
        // (1920 + 2*900, 2*10) → lógico (900, 10): dentro de ambas; gana la sólida.
        let (ignore, over) = decide(&o, (1920.0 + 1800.0, 20.0));
        assert!(!ignore);
        assert_eq!(over.as_deref(), Some("isla-abierta"));

        let o2 = overlay(vec![region("isla", 800.0, 0.0, 300.0, 40.0, false)]);
        let (ignore, over) = decide(&o2, (1920.0 + 1800.0, 20.0));
        assert!(ignore, "un disparador deja pasar los clics");
        assert_eq!(over.as_deref(), Some("isla"));
    }

    #[test]
    fn fuera_de_zonas_y_de_la_ventana_se_ignora() {
        let o = overlay(vec![region("a", 10.0, 10.0, 50.0, 50.0, true)]);
        assert_eq!(decide(&o, (1920.0 + 2000.0, 1000.0)), (true, None));
        // Cursor en otro monitor (a la izquierda de esta ventana).
        assert_eq!(decide(&o, (100.0, 100.0)), (true, None));
    }

    #[test]
    fn captura_mantiene_el_raton_al_arrastrar() {
        let mut o = overlay(vec![region("a", 10.0, 10.0, 50.0, 50.0, true)]);
        o.captured = true;
        assert_eq!(decide(&o, (1920.0 + 2000.0, 1000.0)), (false, None));
    }

    #[test]
    fn zona_ocupada_y_fila_inferior() {
        let o = overlay(vec![]);
        // Zona lógica (100,1000)-(500,1060) → físico (2120,2000)-(2920,2120) con escala 2 y origen 1920.
        let z = region("zone-dock", 100.0, 1000.0, 400.0, 60.0, false);
        assert!(zone_busy(&o, &z, &[(2500, 1900, 3000, 2100)]));
        assert!(!zone_busy(&o, &z, &[(2500, 100, 3000, 1900)]), "ventana que no llega a la zona");
        assert!(!zone_busy(&o, &z, &[(3000, 2000, 3500, 2100)]), "ventana a un lado");
        // El cursor en la última fila del monitor (1 px por debajo de la ventana) sigue contando.
        let o2 = overlay(vec![region("edge", 0.0, 1070.0, 1920.0, 10.0, false)]);
        let (_, over) = decide(&o2, (1920.0 + 1000.0, 2159.0));
        assert_eq!(over.as_deref(), Some("edge"));
        // Las zonas `zone-*` no capturan.
        let o3 = overlay(vec![region("zone-dock", 0.0, 0.0, 1920.0, 1080.0, true)]);
        assert_eq!(decide(&o3, (1920.0 + 100.0, 100.0)), (true, None));
    }

    #[test]
    fn monitores_deseados() {
        let mut c = Config::default();
        c.island.monitors = vec!["A".into()];
        c.dock.enabled = false;
        assert!(wanted(&c, "A"));
        assert!(!wanted(&c, "B"));
        c.island.monitors.clear(); // sin lista = todos
        assert!(wanted(&c, "B"));
        c.island.enabled = false;
        assert!(!wanted(&c, "A"));
    }
}
