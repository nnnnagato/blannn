//! blannn — isla dinámica modular y ligera para Windows.
//!
//! Este archivo es el "pegamento" con Tauri: ventana, bandeja, comandos IPC y
//! los hilos de fondo. La lógica de cada función vive en su propio módulo.

#[cfg(windows)]
mod audio;
#[cfg(not(windows))]
#[path = "audio_stub.rs"]
mod audio;
mod apps;
mod autostart;
mod bgapps;
mod clipboard;
mod launcher;
mod config;
mod devices;
#[cfg(windows)]
mod media;
#[cfg(not(windows))]
#[path = "media_stub.rs"]
mod media;
mod media_model;
mod mem;
mod overlay;
mod shell;
mod sysctl;

use media_model::{Cmd, Event, MediaInfo};

use config::Config;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

const MAX_USER_MODULE_BYTES: u64 = 512 * 1024;
const MAX_USER_MODULES: usize = 32;

#[derive(Default)]
struct MediaCache {
    info: MediaInfo,
    thumb: Option<String>,
}

pub struct AppState {
    config: Mutex<Config>,
    config_path: PathBuf,
    icons: Arc<apps::IconCache>,
    apps_last: Mutex<Vec<apps::RunningApp>>,
    media_tx: Sender<Cmd>,
    media_cache: Mutex<MediaCache>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

// ───────────────────────── ventanas (overlay) ─────────────────────────

/// La interfaz avisa de que ya pintó: se muestran las ventanas (si no están ocultas a propósito).
#[tauri::command]
fn island_ready(app: AppHandle) {
    overlay::apply_visibility(&app);
}

/// Abre Ajustes en la isla (la barra lateral y el dock lo piden desde su propia ventana).
#[tauri::command]
fn open_settings(app: AppHandle) {
    overlay::set_user_hidden(&app, false);
    let _ = app.emit("blannn:open-settings", ());
}

#[tauri::command]
fn overlay_info(window: WebviewWindow) -> Option<overlay::OverlayInfo> {
    overlay::info_for(window.app_handle(), window.label())
}

/// Zonas interactivas de esta ventana (el resto deja pasar los clics).
#[tauri::command]
fn overlay_regions(window: WebviewWindow, regions: Vec<overlay::Region>) {
    overlay::set_regions(window.app_handle(), window.label(), regions);
}

/// Mantiene el ratón capturado mientras se arrastra (p. ej. un deslizador).
#[tauri::command]
fn overlay_capture(window: WebviewWindow, on: bool) {
    overlay::set_captured(window.app_handle(), window.label(), on);
}

/// Un campo de texto de la interfaz recibió o perdió el foco: activa la ventana para poder escribir.
#[tauri::command]
fn text_focus(window: WebviewWindow, on: bool) {
    overlay::text_focus(&window, on);
}

#[tauri::command]
fn monitors_list(app: AppHandle) -> Vec<overlay::MonitorInfo> {
    overlay::monitors(&app)
}

fn resync(app: &AppHandle) {
    let cfg = lock(&app.state::<AppState>().config).clone();
    if let Err(e) = overlay::sync(app, &cfg) {
        eprintln!("blannn: no se pudieron ajustar las ventanas: {e}");
    }
    apply_shell(app, &cfg);
}

/// Oculta la barra de Windows y reserva la franja del dock (o la devuelve si está desactivado).
fn apply_shell(app: &AppHandle, cfg: &config::Config) {
    let replace = cfg.dock.enabled && cfg.dock.replace_taskbar;
    // Sin `reserve`, la barra de Windows se oculta pero no se reserva espacio: las ventanas
    // llegan hasta abajo y el dock flota sobre ellas.
    let bars = if replace && cfg.dock.reserve { overlay::shell_bars(app) } else { Vec::new() };
    shell::apply(replace, &bars);
}

#[tauri::command]
fn start_menu() {
    shell::start_menu();
}

/// Añade una línea a `%APPDATA%\blannn\blannn.log` (se recorta a ~200 KB).
pub fn log_line(line: &str) {
    use std::io::Write;
    let dir = config::data_dir();
    let path = dir.join("blannn.log");
    if std::fs::metadata(&path).map(|m| m.len() > 200_000).unwrap_or(false) {
        let _ = std::fs::remove_file(&path);
    }
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let line: String = line.chars().take(2000).collect();
        let _ = writeln!(f, "{line}");
    }
}

/// Registro de errores de la interfaz.
#[tauri::command]
fn ui_log(window: tauri::WebviewWindow, msg: String) {
    log_line(&format!("[{}] {}", window.label(), msg));
}

// ───────────────────────── barra de tareas ─────────────────────────

#[tauri::command]
fn apps_running(state: State<'_, AppState>) -> Vec<apps::RunningApp> {
    lock(&state.apps_last).clone()
}

/// Iconos (data URL) de las rutas pedidas; los que falten se generan aparte.
#[tauri::command]
fn apps_icons(
    app: AppHandle,
    state: State<'_, AppState>,
    exes: Vec<String>,
) -> std::collections::HashMap<String, String> {
    let (ready, missing) = state.icons.lookup(&exes);
    if !missing.is_empty() {
        state.icons.generate(missing, move || {
            let _ = app.emit("apps:icons-ready", ());
        });
    }
    ready
}

#[tauri::command]
fn app_focus(state: State<'_, AppState>, hwnd: i64) -> Result<(), String> {
    // Solo ventanas que acabamos de listar: no se enfoca un HWND arbitrario.
    if !lock(&state.apps_last).iter().any(|a| a.hwnd == hwnd || a.windows.iter().any(|w| w.hwnd == hwnd)) {
        return Err("ventana desconocida".into());
    }
    apps::focus(hwnd);
    Ok(())
}

/// Abre una app. Solo se permiten las ancladas en la configuración o las que ya están abiertas.
#[tauri::command]
fn app_launch(state: State<'_, AppState>, path: String, args: Option<String>) -> Result<(), String> {
    let same = |a: &str| a.eq_ignore_ascii_case(&path);
    let pinned = lock(&state.config).dock.pinned.iter().any(|p| same(&p.path));
    let running = lock(&state.apps_last).iter().any(|a| same(&a.exe));
    if !pinned && !running {
        return Err("esa app no está anclada".into());
    }
    let args = args.unwrap_or_default();
    if args.len() > 1024 {
        return Err("argumentos demasiado largos".into());
    }
    apps::launch(&path, &args)
}

#[tauri::command]
fn clipboard_list() -> Vec<clipboard::Clip> {
    clipboard::HISTORY.list()
}

/// Copia al portapapeles una entrada del historial (queda lista para Ctrl+V).
#[tauri::command]
fn clipboard_use(id: u64) -> Result<(), String> {
    let t = clipboard::HISTORY.get(id).ok_or("esa entrada ya no existe")?;
    clipboard::sys::write_text(&t)
}

#[tauri::command]
fn clipboard_pin(id: u64) {
    clipboard::HISTORY.toggle_pin(id);
}

#[tauri::command]
fn clipboard_remove(id: u64) {
    clipboard::HISTORY.remove(id);
}

#[tauri::command]
fn clipboard_clear() {
    clipboard::HISTORY.clear();
}

#[tauri::command]
async fn launcher_search(query: String) -> Vec<launcher::Entry> {
    if query.len() > 80 {
        return Vec::new();
    }
    tauri::async_runtime::spawn_blocking(move || launcher::search(&query, 7)).await.unwrap_or_default()
}

#[tauri::command]
async fn launcher_launch(lnk: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || launcher::launch(&lnk)).await.map_err(|e| e.to_string())?
}

fn start_apps_thread(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("blannn-apps".into())
        .spawn(move || loop {
            let (enabled, hidden) = {
                let state = app.state::<AppState>();
                let on = lock(&state.config).dock.enabled;
                let o = app.state::<overlay::OverlayState>();
                let g = o.0.lock().unwrap_or_else(|e| e.into_inner());
                (on, g.user_hidden || (g.fs_hidden && g.fs_pos.is_none()))
            };
            if enabled && !hidden {
                let now = apps::running();
                let state = app.state::<AppState>();
                let changed = {
                    let mut last = lock(&state.apps_last);
                    if *last != now {
                        *last = now.clone();
                        true
                    } else {
                        false
                    }
                };
                if changed {
                    let _ = app.emit("apps:update", now);
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(if enabled && !hidden {
                1500
            } else {
                5000
            }));
        });
}

// ───────────────────────── configuración ─────────────────────────

fn public_config(state: &AppState) -> Config {
    let mut c = lock(&state.config).clone();
    c.autostart = autostart::is_enabled();
    c
}

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> Config {
    public_config(&state)
}

// `async`: crear ventanas desde un comando síncrono puede bloquear Tauri en Windows.
#[tauri::command]
async fn set_config(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: serde_json::Value,
) -> Result<Config, String> {
    let old = lock(&state.config).clone();
    let new = old.with_patch(patch)?;
    if new.autostart != autostart::is_enabled() {
        autostart::set_enabled(new.autostart)?;
    }
    config::save(&state.config_path, &new)?;
    let layout_changed = new.island.enabled != old.island.enabled
        || new.island.monitors != old.island.monitors
        || new.dock.enabled != old.dock.enabled
        || new.dock.monitors != old.dock.monitors
        || new.dock.replace_taskbar != old.dock.replace_taskbar
        ;
    *lock(&state.config) = new;
    if layout_changed {
        resync(&app);
    }
    let _ = app.emit("blannn:config-changed", ());
    Ok(public_config(&state))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    data_dir: String,
    modules_dir: String,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    let dir = config::data_dir();
    AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: dir.display().to_string(),
        modules_dir: dir.join("modules").display().to_string(),
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

// ───────────────────────── módulos de usuario ─────────────────────────

#[derive(Serialize)]
struct UserModule {
    id: String,
    source: String,
}

fn read_module_source(path: &std::path::Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_USER_MODULE_BYTES {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

/// Lee `%APPDATA%\blannn\modules\<id>\index.js` y `modules\<id>.js`.
#[tauri::command]
fn list_user_modules() -> Vec<UserModule> {
    let dir = config::data_dir().join("modules");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        if out.len() >= MAX_USER_MODULES {
            break;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let (id, file) = if path.is_dir() {
            (name, path.join("index.js"))
        } else if let Some(stem) = name.strip_suffix(".js") {
            (stem.to_string(), path)
        } else {
            continue;
        };
        if let Some(source) = read_module_source(&file) {
            out.push(UserModule { id, source });
        }
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

// ───────── estado del sistema y controles rápidos ─────────

#[tauri::command]
fn sys_stats() -> sysctl::Stats {
    sysctl::stats()
}

#[tauri::command]
async fn radios_get() -> Result<sysctl::Radios, String> {
    tauri::async_runtime::spawn_blocking(sysctl::radios).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn radio_set(kind: String, on: bool) -> Result<sysctl::Radios, String> {
    tauri::async_runtime::spawn_blocking(move || sysctl::set_radio(&kind, on))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn brightness_get() -> Result<Option<u32>, String> {
    tauri::async_runtime::spawn_blocking(sysctl::brightness_get).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn brightness_set(percent: u32) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || sysctl::brightness_set(percent))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn mixer_list() -> Result<Vec<sysctl::MixerApp>, String> {
    tauri::async_runtime::spawn_blocking(sysctl::mixer).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn mixer_set(exe: String, volume: Option<f32>, muted: Option<bool>) -> Result<(), String> {
    if exe.len() > 520 {
        return Err("ruta demasiado larga".into());
    }
    tauri::async_runtime::spawn_blocking(move || sysctl::mixer_set(&exe, volume, muted))
        .await
        .map_err(|e| e.to_string())
}

/// Sesión de audio de la fuente que suena en el reproductor (para ajustar su volumen, no el general).
#[tauri::command]
async fn media_volume(app: String) -> Result<Option<sysctl::MixerApp>, String> {
    if app.len() > 520 {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || sysctl::mixer_for(&app)).await.map_err(|e| e.to_string())
}

/// Apps con ventana (también las ocultas en la bandeja) que se pueden cerrar.
/// Cuadro "Abrir archivo" de Windows para anclar una app, carpeta o archivo en la barra. `None` si se cancela.
#[tauri::command]
async fn pick_file() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(apps::pick_file).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn bg_apps() -> Result<Vec<bgapps::BgApp>, String> {
    tauri::async_runtime::spawn_blocking(bgapps::list).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn bg_app_close(exe: String) -> Result<u32, String> {
    if exe.len() > 520 {
        return Err("ruta demasiado larga".into());
    }
    tauri::async_runtime::spawn_blocking(move || bgapps::close(&exe)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn audio_outputs() -> Result<Vec<devices::OutDevice>, String> {
    tauri::async_runtime::spawn_blocking(devices::outputs).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn audio_set_output(id: String) -> Result<(), String> {
    if id.is_empty() || id.len() > 300 {
        return Err("id no válido".into());
    }
    tauri::async_runtime::spawn_blocking(move || devices::set_output(&id))
        .await
        .map_err(|e| e.to_string())?
}

/// Abre una página de GitHub en el navegador (solo https://github.com/…, para avisos de actualización).
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/") || url.len() > 300 || url.chars().any(|c| c.is_control() || c == ' ') {
        return Err("dirección no permitida".into());
    }
    apps::launch(&url, "")
}

#[tauri::command]
fn open_modules_dir() -> Result<(), String> {
    let dir = config::data_dir().join("modules");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

// ───────────────────────── medios ─────────────────────────

#[derive(Serialize)]
struct MediaSnapshot {
    info: MediaInfo,
    thumb: Option<String>,
}

#[tauri::command]
fn media_get(state: State<'_, AppState>) -> MediaSnapshot {
    let c = lock(&state.media_cache);
    MediaSnapshot {
        info: c.info.clone(),
        thumb: c.thumb.clone(),
    }
}

#[tauri::command]
fn media_cmd(state: State<'_, AppState>, cmd: String) -> Result<(), String> {
    let c = match cmd.as_str() {
        "play_pause" => Cmd::PlayPause,
        "next" => Cmd::Next,
        "prev" => Cmd::Prev,
        _ => return Err(format!("comando de medios desconocido: {cmd}")),
    };
    state.media_tx.send(c).map_err(|e| e.to_string())
}

#[tauri::command]
fn media_seek(state: State<'_, AppState>, position_ms: u64) -> Result<(), String> {
    state
        .media_tx
        .send(Cmd::Seek(position_ms))
        .map_err(|e| e.to_string())
}

// ───────────────────────── volumen ─────────────────────────
// `async` para que no corran en el hilo principal (COM/MTA).

#[tauri::command]
async fn volume_get() -> Result<audio::VolumeState, String> {
    audio::get()
}

#[tauri::command]
async fn volume_set(level: f32) -> Result<audio::VolumeState, String> {
    audio::set_level(level)
}

#[tauri::command]
async fn volume_mute(muted: bool) -> Result<audio::VolumeState, String> {
    audio::set_mute(muted)
}

// ───────────────────────── bandeja ─────────────────────────

#[cfg(windows)]
fn system_is_spanish() -> bool {
    use windows::Win32::Globalization::GetUserDefaultLocaleName;
    let mut buf = [0u16; 85];
    let n = unsafe { GetUserDefaultLocaleName(&mut buf) };
    n > 0 && String::from_utf16_lossy(&buf[..(n as usize).saturating_sub(1)]).starts_with("es")
}

#[cfg(not(windows))]
fn system_is_spanish() -> bool {
    std::env::var("LANG")
        .map(|l| l.starts_with("es"))
        .unwrap_or(false)
}

fn build_tray(app: &AppHandle, language: &str) -> tauri::Result<()> {
    let es = match language {
        "es" => true,
        "en" => false,
        _ => system_is_spanish(),
    };
    let (l_toggle, l_settings, l_auto, l_quit) = if es {
        (
            "Mostrar / ocultar isla",
            "Configuración",
            "Iniciar con Windows",
            "Salir",
        )
    } else {
        (
            "Show / hide island",
            "Settings",
            "Start with Windows",
            "Quit",
        )
    };
    let toggle = MenuItem::with_id(app, "toggle", l_toggle, true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", l_settings, true, None::<&str>)?;
    let auto = CheckMenuItem::with_id(
        app,
        "autostart",
        l_auto,
        true,
        autostart::is_enabled(),
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", l_quit, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &settings, &auto, &sep, &quit])?;

    let auto_item = auto.clone();
    let mut builder = TrayIconBuilder::with_id("blannn")
        .tooltip("blannn")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "toggle" => overlay::toggle_user_hidden(app),
            "settings" => {
                overlay::set_user_hidden(app, false);
                let _ = app.emit("blannn:open-settings", ());
            }
            "autostart" => {
                let want = !autostart::is_enabled();
                let applied = autostart::set_enabled(want).is_ok();
                let actual = if applied { want } else { !want };
                let _ = auto_item.set_checked(actual);
                if applied {
                    let state = app.state::<AppState>();
                    let mut cfg = lock(&state.config).clone();
                    cfg.autostart = actual;
                    let _ = config::save(&state.config_path, &cfg);
                    *lock(&state.config) = cfg;
                    let _ = app.emit("blannn:config-changed", ());
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                overlay::toggle_user_hidden(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

// ───────────────────────── arranque ─────────────────────────

/// Mide el volumen real de lo que suena (unas 16 veces por segundo; menos si hay silencio)
/// y lo publica como `audio:level` (0–1) para que las barras de la isla bailen con la música.
fn spawn_meter_thread(app: &AppHandle) {
    let handle = app.clone();
    let _ = std::thread::Builder::new()
        .name("blannn-meter".into())
        .spawn(move || {
            let mut meter: Option<audio::PeakMeter> = None;
            let (mut last, mut idle, mut age) = (-1.0f32, 0u32, 0u32);
            loop {
                // Reabre el medidor de vez en cuando (por si cambió el dispositivo de salida).
                if meter.is_none() || age > 150 {
                    meter = audio::PeakMeter::open().ok();
                    age = 0;
                }
                age += 1;
                let v = meter.as_ref().map(|m| m.peak()).unwrap_or(0.0);
                if (v - last).abs() > 0.015 || (v == 0.0 && last != 0.0) {
                    last = v;
                    let _ = handle.emit("audio:level", v);
                }
                idle = if v < 0.002 { idle + 1 } else { 0 };
                std::thread::sleep(std::time::Duration::from_millis(if idle > 30 { 300 } else { 60 }));
            }
        });
}

fn spawn_media_thread(app: &AppHandle, rx: mpsc::Receiver<Cmd>) {
    let handle = app.clone();
    let _ = std::thread::Builder::new()
        .name("blannn-media".into())
        .spawn(move || {
            media::run(rx, move |ev| {
                let state = handle.state::<AppState>();
                match ev {
                    Event::Info(info) => {
                        lock(&state.media_cache).info = info.clone();
                        let _ = handle.emit("media:info", info);
                    }
                    Event::Thumb(thumb) => {
                        lock(&state.media_cache).thumb = thumb.clone();
                        let _ = handle.emit("media:thumb", thumb);
                    }
                }
            });
        });
}

pub fn run() {
    // Si hay un fallo, la barra de Windows no debe quedar oculta.
    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        shell::restore();
        prev_hook(info);
    }));
    let config_path = config::data_dir().join("config.json");
    let cfg = config::load(&config_path);
    if !config_path.exists() {
        let _ = config::save(&config_path, &cfg);
    }
    let language = cfg.language.clone();
    let (media_tx, media_rx) = mpsc::channel();

    let state = AppState {
        config: Mutex::new(cfg),
        config_path,
        icons: Arc::new(apps::IconCache::default()),
        apps_last: Mutex::new(Vec::new()),
        media_tx,
        media_cache: Mutex::new(MediaCache::default()),
    };

    tauri::Builder::default()
        // Debe ser el primer plugin: evita dos instancias a la vez.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            overlay::set_user_hidden(app, false);
        }))
        .manage(state)
        .manage(overlay::OverlayState::default())
        .invoke_handler(tauri::generate_handler![
            island_ready,
            open_settings,
            start_menu,
            clipboard_list,
            clipboard_use,
            clipboard_pin,
            clipboard_remove,
            clipboard_clear,
            launcher_search,
            launcher_launch,
            ui_log,
            overlay_info,
            overlay_regions,
            overlay_capture,
            text_focus,
            monitors_list,
            apps_running,
            apps_icons,
            app_focus,
            app_launch,
            get_config,
            set_config,
            app_info,
            quit_app,
            list_user_modules,
            open_modules_dir,
            open_url,
            sys_stats,
            radios_get,
            radio_set,
            brightness_get,
            brightness_set,
            mixer_list,
            mixer_set,
            media_volume,
            bg_apps,
            pick_file,
            bg_app_close,
            audio_outputs,
            audio_set_output,
            media_get,
            media_cmd,
            media_seek,
            volume_get,
            volume_set,
            volume_mute,
        ])
        .setup(move |app| {
            mem::iniciar();
            let handle = app.handle().clone();
            // Si el inicio automático está activo, refresca la ruta del exe
            // (por si el usuario movió la carpeta).
            if autostart::is_enabled() {
                let _ = autostart::set_enabled(true);
            }
            // Si un cierre brusco dejó la barra de Windows oculta, se restaura antes de nada.
            shell::recover_after_crash();
            spawn_media_thread(&handle, media_rx);
            spawn_meter_thread(&handle);
            build_tray(&handle, &language)?;
            resync(&handle);
            overlay::start_poller(handle.clone());
            overlay::start_zones(handle.clone());
            {
                let h1 = handle.clone();
                let h2 = handle.clone();
                overlay::start_watcher(
                    handle.clone(),
                    Arc::new(move || lock(&h1.state::<AppState>().config).hide_on_fullscreen),
                    Arc::new(move || resync(&h2)),
                );
            }
            start_apps_thread(handle.clone());
            clipboard::start();
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error al iniciar blannn")
        .run(|_app, event| {
            // Cerrar la última ventana (p. ej. al cambiar de monitor) no debe cerrar la app:
            // solo sale con "Salir" (`exit(0)`).
            match event {
                tauri::RunEvent::ExitRequested { api, code, .. } => {
                    if code.is_none() {
                        api.prevent_exit();
                    }
                }
                // Al salir, la barra de Windows vuelve a su estado.
                tauri::RunEvent::Exit => shell::restore(),
                _ => {}
            }
        });
}
