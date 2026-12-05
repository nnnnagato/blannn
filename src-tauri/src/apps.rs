//! Barra de tareas: apps abiertas, iconos, enfocar y lanzar.
//!
//! * Apps abiertas: `EnumWindows` + filtros (visible, sin dueño, no "cloaked").
//! * Iconos: se extraen una sola vez con un PowerShell oculto
//!   (`ExtractAssociatedIcon`) y se guardan como PNG en `%APPDATA%\blannn\icons`.
//!   Así no hay código GDI inseguro y el coste es único por aplicación.
//! * Lanzar: `ShellExecuteW` (sin pasar por `cmd`, no hay inyección de comandos).

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;

/// Una ventana de una app (para listar y cambiar entre varias sin Alt+Tab).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct AppWin {
    pub hwnd: i64,
    pub title: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunningApp {
    /// Ruta completa del .exe.
    pub exe: String,
    /// Nombre corto (nombre del archivo sin extensión).
    pub name: String,
    /// Título de la ventana más reciente.
    pub title: String,
    /// Identificador de ventana (HWND) para enfocarla.
    pub hwnd: i64,
    /// Cuántas ventanas tiene abiertas.
    pub count: u32,
    /// ¿Alguna de sus ventanas es la activa ahora?
    pub focused: bool,
    /// Todas sus ventanas (la más reciente primero).
    pub windows: Vec<AppWin>,
}

/// Nombre corto a partir de una ruta (sirve para rutas de Windows en cualquier sistema).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn short_name(path: &str) -> String {
    let file = path.rsplit(['/', '\\']).next().unwrap_or("");
    file.rsplit_once('.')
        .map(|(a, _)| a)
        .unwrap_or(file)
        .to_string()
}

/// Procesos de sistema que no tienen sentido en una barra de tareas.
#[cfg_attr(not(windows), allow(dead_code))]
const IGNORED: &[&str] = &[
    "applicationframehost",
    "textinputhost",
    "searchhost",
    "startmenuexperiencehost",
    "shellexperiencehost",
    "lockapp",
    "systemsettings",
];

#[cfg_attr(not(windows), allow(dead_code))]
pub fn is_ignored(exe: &str) -> bool {
    let n = short_name(exe).to_lowercase();
    IGNORED.contains(&n.as_str())
}

/// Hash FNV-1a (estable, sin dependencias) para nombrar el icono en caché.
fn fnv(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.to_lowercase().bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn icons_dir() -> PathBuf {
    // "icons-v3": los de versiones anteriores eran de 32 px o salían del revés.
    crate::config::data_dir().join("icons-v3")
}

fn icon_file(exe: &str) -> PathBuf {
    icons_dir().join(format!("{:016x}.png", fnv(exe)))
}

fn to_data_url(path: &std::path::Path) -> Option<String> {
    use base64::Engine;
    let bytes = std::fs::read(path).ok()?;
    if bytes.is_empty() || bytes.len() > 256 * 1024 {
        return None;
    }
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[derive(Default)]
pub struct IconCache {
    ready: Mutex<HashMap<String, String>>,
    pending: Mutex<HashSet<String>>,
    failed: Mutex<HashSet<String>>,
}

impl IconCache {
    /// Devuelve los iconos ya listos y devuelve además las rutas que faltan por generar.
    pub fn lookup(&self, exes: &[String]) -> (HashMap<String, String>, Vec<String>) {
        let mut out = HashMap::new();
        let mut missing = Vec::new();
        let mut ready = self.ready.lock().unwrap_or_else(|e| e.into_inner());
        let failed = self.failed.lock().unwrap_or_else(|e| e.into_inner());
        for exe in exes.iter().take(64) {
            if let Some(url) = ready.get(exe) {
                out.insert(exe.clone(), url.clone());
            } else if let Some(url) = to_data_url(&icon_file(exe)) {
                ready.insert(exe.clone(), url.clone());
                out.insert(exe.clone(), url);
            } else if !failed.contains(exe) {
                missing.push(exe.clone());
            }
        }
        (out, missing)
    }

    /// Genera en segundo plano los iconos que faltan; al terminar llama a `done`.
    pub fn generate<F>(self: &std::sync::Arc<Self>, missing: Vec<String>, done: F)
    where
        F: Fn() + Send + Sync + 'static,
    {
        let todo: Vec<String> = {
            let mut p = self.pending.lock().unwrap_or_else(|e| e.into_inner());
            missing.into_iter().filter(|m| p.insert(m.clone())).collect()
        };
        if todo.is_empty() {
            return;
        }
        let me = self.clone();
        let _ = std::thread::Builder::new()
            .name("blannn-icons".into())
            .spawn(move || {
                let mut any = false;
                for exe in todo {
                    let ok = extract_icon(&exe, &icon_file(&exe));
                    if !ok {
                        me.failed
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .insert(exe.clone());
                    }
                    any |= ok;
                    me.pending
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(&exe);
                }
                if any {
                    done();
                }
            });
    }
}

// ───────────────────────── Windows ─────────────────────────

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use std::os::windows::process::CommandExt;
    use windows::core::{w, BOOL, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindow, GetWindowLongPtrW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow,
        GWL_EXSTYLE, GW_OWNER, SW_RESTORE, SW_SHOWNORMAL, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    struct Raw {
        hwnd: isize,
        pid: u32,
        title: String,
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        // SAFETY: `lparam` es el puntero al Vec que `running()` mantiene vivo durante la llamada.
        let out = unsafe { &mut *(lparam.0 as *mut Vec<Raw>) };
        if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
            return BOOL(1);
        }
        let ex = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
        let owned = unsafe { GetWindow(hwnd, GW_OWNER) }
            .map(|h| !h.0.is_null())
            .unwrap_or(false);
        if (ex & WS_EX_TOOLWINDOW.0 != 0 && ex & WS_EX_APPWINDOW.0 == 0) || owned {
            return BOOL(1);
        }
        let mut cloaked: u32 = 0;
        let _ = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut c_void,
                std::mem::size_of::<u32>() as u32,
            )
        };
        if cloaked != 0 {
            return BOOL(1);
        }
        let mut buf = [0u16; 256];
        let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
        if n <= 0 {
            return BOOL(1);
        }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        out.push(Raw {
            hwnd: hwnd.0 as isize,
            pid,
            title: String::from_utf16_lossy(&buf[..n as usize]),
        });
        BOOL(1)
    }

    pub fn exe_of(pid: u32) -> Option<String> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                h,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(h);
            if ok {
                Some(String::from_utf16_lossy(&buf[..len as usize]))
            } else {
                None
            }
        }
    }

    pub fn running() -> Vec<RunningApp> {
        let mut raw: Vec<Raw> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(collect), LPARAM(&mut raw as *mut Vec<Raw> as isize));
        }
        let me = unsafe { GetCurrentProcessId() };
        let fg = unsafe { GetForegroundWindow() }.0 as isize;
        let mut order: Vec<String> = Vec::new();
        let mut map: HashMap<String, RunningApp> = HashMap::new();
        let mut pid_cache: HashMap<u32, Option<String>> = HashMap::new();
        for r in raw {
            if r.pid == me {
                continue;
            }
            let exe = match pid_cache.entry(r.pid).or_insert_with(|| exe_of(r.pid)).clone() {
                Some(e) => e,
                None => continue,
            };
            if is_ignored(&exe) {
                continue;
            }
            let key = exe.to_lowercase();
            let focused = r.hwnd == fg;
            match map.get_mut(&key) {
                Some(a) => {
                    a.count += 1;
                    a.focused |= focused;
                    if a.windows.len() < 12 {
                        a.windows.push(AppWin { hwnd: r.hwnd as i64, title: r.title });
                    }
                }
                None => {
                    order.push(key.clone());
                    map.insert(
                        key,
                        RunningApp {
                            name: short_name(&exe),
                            exe,
                            windows: vec![AppWin { hwnd: r.hwnd as i64, title: r.title.clone() }],
                            title: r.title,
                            hwnd: r.hwnd as i64,
                            count: 1,
                            focused,
                        },
                    );
                }
            }
        }
        order.into_iter().filter_map(|k| map.remove(&k)).collect()
    }

    pub fn focus(hwnd: i64) {
        let h = HWND(hwnd as isize as *mut c_void);
        unsafe {
            if IsIconic(h).as_bool() {
                let _ = ShowWindow(h, SW_RESTORE);
            }
            let _ = SetForegroundWindow(h);
        }
    }

    pub fn launch(path: &str, args: &str) -> Result<(), String> {
        let file = HSTRING::from(path);
        let params = HSTRING::from(args);
        let r = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                &file,
                &params,
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        // ShellExecute devuelve un valor > 32 si tuvo éxito.
        if (r.0 as isize) > 32 {
            Ok(())
        } else {
            Err(format!("no se pudo abrir {path} (código {})", r.0 as isize))
        }
    }

    /// Selector de archivos nativo (WinForms en un PowerShell oculto con hilo STA). Resuelve accesos directos.
    pub fn pick_file() -> Option<String> {
        let script = "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog;             $d.Title='blannn'; $d.Filter='Aplicaciones y accesos directos|*.exe;*.lnk|Todos los archivos|*.*'; $d.DereferenceLinks=$true;             if($d.ShowDialog() -eq 'OK'){[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Write-Output $d.FileName}";
        let out = std::process::Command::new("powershell.exe")
            .args(["-STA", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .stderr(std::process::Stdio::null())
            .output()
            .ok()?;
        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if path.is_empty() || path.len() > 520 { None } else { Some(path) }
    }

    pub fn extract_icon(exe: &str, dest: &std::path::Path) -> bool {
        if let Some(dir) = dest.parent() {
            if std::fs::create_dir_all(dir).is_err() {
                return false;
            }
        }
        // Icono de 128 px con transparencia (IShellItemImageFactory); si falla, el de 32 px de siempre.
        let script = format!(
            "{}\nif (-not (Test-Path -LiteralPath $env:BLANNN_DST)) {{ $i=[System.Drawing.Icon]::ExtractAssociatedIcon($env:BLANNN_SRC); if($i -eq $null){{exit 2}}; $i.ToBitmap().Save($env:BLANNN_DST,[System.Drawing.Imaging.ImageFormat]::Png) }}",
            include_str!("icon_extract.ps1").replace("{ exit 2 }", "{ }")
        );
        use base64::Engine;
        let utf16: Vec<u8> = script.encode_utf16().flat_map(|c| c.to_le_bytes()).collect();
        let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);
        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", &encoded])
            .env("BLANNN_SRC", exe)
            .env("BLANNN_DST", dest)
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
            && dest.exists()
    }
}

// ───────────────────────── otros sistemas (solo desarrollo) ─────────────────────────

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub fn running() -> Vec<RunningApp> {
        Vec::new()
    }
    #[allow(dead_code)]
    pub fn exe_of(_pid: u32) -> Option<String> {
        None
    }
    pub fn focus(_hwnd: i64) {}
    pub fn launch(_path: &str, _args: &str) -> Result<(), String> {
        Err("solo disponible en Windows".into())
    }
    pub fn pick_file() -> Option<String> {
        None
    }
    pub fn extract_icon(_exe: &str, _dest: &std::path::Path) -> bool {
        false
    }
}

#[cfg_attr(not(windows), allow(unused_imports))]
pub use imp::exe_of;
pub use imp::{focus, launch, pick_file, running};
use imp::extract_icon;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nombres_y_filtros() {
        assert_eq!(short_name("C:\\Program Files\\Brave\\brave.exe"), "brave");
        assert_eq!(short_name("notepad"), "notepad");
        assert!(is_ignored("C:\\Windows\\System32\\ApplicationFrameHost.exe"));
        assert!(!is_ignored("C:\\x\\discord.exe"));
    }

    #[test]
    fn hash_estable_e_insensible_a_mayusculas() {
        assert_eq!(fnv("C:\\A\\B.exe"), fnv("c:\\a\\b.EXE"));
        assert_ne!(fnv("a"), fnv("b"));
    }

    #[test]
    fn cache_pide_lo_que_falta() {
        let c = IconCache::default();
        let (got, missing) = c.lookup(&["C:\\no\\existe-blannn-test.exe".into()]);
        assert!(got.is_empty());
        assert_eq!(missing.len(), 1);
    }
}

#[cfg(all(test, windows))]
mod tests_icon {
    #[test]
    #[ignore = "usa PowerShell y el escritorio real"]
    fn icono_hd() {
        let dest = std::env::temp_dir().join("blannn-test-icon.png");
        let _ = std::fs::remove_file(&dest);
        let ok = super::extract_icon(r"C:\Windows\System32\notepad.exe", &dest);
        let len = std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
        println!("ok={ok} bytes={len} -> {}", dest.display());
        assert!(ok && len > 0);
    }
}
