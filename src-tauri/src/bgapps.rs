//! Lista y cierre de aplicaciones, incluidas las que viven en la bandeja del sistema
//! (Spotify, Discord, Steam…) y no aparecen en la barra de tareas.
//!
//! * Listado: `EnumWindows` sin filtrar por visibilidad. Una app con ventana (aunque esté
//!   oculta en la bandeja) cuenta; los procesos de `%WINDIR%` y el propio blannn se excluyen.
//! * Cierre: se termina el árbol de procesos del mismo `.exe` (como "Finalizar tarea").
//!   Solo se puede cerrar un `.exe` que aparezca en el listado recién calculado.
//!
//! Todo ocurre bajo demanda: nada corre en segundo plano.

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BgApp {
    /// Ruta completa del .exe.
    pub exe: String,
    pub name: String,
    /// Procesos que se cerrarían.
    pub procs: u32,
    /// ¿Tiene alguna ventana visible (aparece en la barra de tareas)?
    pub visible: bool,
    /// Memoria privada que liberaría cerrarla (MB).
    pub mem_mb: u32,
}

/// Ejecutables que nunca se ofrecen aunque tengan ventanas ocultas.
#[cfg_attr(not(windows), allow(dead_code))]
const PROTECTED: &[&str] = &[
    "explorer", "dwm", "winlogon", "csrss", "services", "lsass", "svchost", "ctfmon", "sihost", "taskhostw",
    "runtimebroker", "textinputhost", "applicationframehost", "searchhost", "startmenuexperiencehost",
    "shellexperiencehost", "msedgewebview2", "securityhealthsystray", "blannn",
];

#[cfg_attr(not(windows), allow(dead_code))]
fn is_protected(exe: &str) -> bool {
    let n = crate::apps::short_name(exe).to_lowercase();
    PROTECTED.contains(&n.as_str())
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::collections::HashMap;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible,
        GW_OWNER,
    };

    struct Win {
        pid: u32,
        visible: bool,
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        // SAFETY: `lparam` apunta al Vec que `list()` mantiene vivo durante la llamada.
        let out = unsafe { &mut *(lparam.0 as *mut Vec<Win>) };
        if unsafe { GetWindowTextLengthW(hwnd) } <= 0 {
            return BOOL(1);
        }
        if unsafe { GetWindow(hwnd, GW_OWNER) }.map(|h| !h.0.is_null()).unwrap_or(false) {
            return BOOL(1);
        }
        let mut cls = [0u16; 64];
        let n = unsafe { GetClassNameW(hwnd, &mut cls) };
        let cls = String::from_utf16_lossy(&cls[..n.max(0) as usize]);
        if cls.contains("IME") || cls.starts_with("MSCTFIME") {
            return BOOL(1);
        }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        out.push(Win { pid, visible: unsafe { IsWindowVisible(hwnd) }.as_bool() });
        BOOL(1)
    }

    /// Todos los procesos: `(pid, nombre de archivo en minúsculas)`.
    fn processes() -> Vec<(u32, String)> {
        let mut out = Vec::new();
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snap, &mut e).is_ok() {
                loop {
                    let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                    out.push((e.th32ProcessID, String::from_utf16_lossy(&e.szExeFile[..len]).to_lowercase()));
                    if Process32NextW(snap, &mut e).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        out
    }

    fn file_name(path: &str) -> String {
        path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase()
    }

    /// Procesos (pid) cuyo ejecutable es exactamente `exe`.
    fn pids_of(exe: &str, all: &[(u32, String)]) -> Vec<u32> {
        let want = file_name(exe);
        all.iter()
            .filter(|(_, n)| *n == want)
            .filter(|(pid, _)| crate::apps::exe_of(*pid).map(|p| p.eq_ignore_ascii_case(exe)).unwrap_or(false))
            .map(|(pid, _)| *pid)
            .collect()
    }

    /// Memoria privada (bytes) de un proceso; 0 si no se puede leer.
    fn private_bytes(pid: u32) -> u64 {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return 0 };
            let mut c = PROCESS_MEMORY_COUNTERS_EX::default();
            c.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
            let ok = GetProcessMemoryInfo(h, &mut c as *mut _ as *mut PROCESS_MEMORY_COUNTERS, c.cb).is_ok();
            let _ = CloseHandle(h);
            if ok { c.PrivateUsage as u64 } else { 0 }
        }
    }

    pub fn list() -> Vec<BgApp> {
        let mut wins: Vec<Win> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(collect), LPARAM(&mut wins as *mut Vec<Win> as isize));
        }
        let me = unsafe { GetCurrentProcessId() };
        let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into()).to_lowercase();
        let mut map: HashMap<String, BgApp> = HashMap::new();
        let mut order: Vec<String> = Vec::new();
        let mut seen_pid: HashMap<u32, Option<String>> = HashMap::new();
        for w in wins {
            if w.pid == me {
                continue;
            }
            let Some(exe) = seen_pid.entry(w.pid).or_insert_with(|| crate::apps::exe_of(w.pid)).clone() else { continue };
            let key = exe.to_lowercase();
            if key.starts_with(&windir) || is_protected(&exe) {
                continue;
            }
            match map.get_mut(&key) {
                Some(a) => a.visible |= w.visible,
                None => {
                    order.push(key.clone());
                    map.insert(key, BgApp { name: crate::apps::short_name(&exe), exe, procs: 0, visible: w.visible, mem_mb: 0 });
                }
            }
        }
        let all = processes();
        let mut out: Vec<BgApp> = order.into_iter().filter_map(|k| map.remove(&k)).collect();
        for a in &mut out {
            let pids = pids_of(&a.exe, &all);
            a.procs = pids.len() as u32;
            a.mem_mb = (pids.iter().map(|p| private_bytes(*p)).sum::<u64>() / (1024 * 1024)) as u32;
        }
        out.retain(|a| a.procs > 0);
        // Las que más memoria ocupan primero: son las que más conviene cerrar.
        out.sort_by(|a, b| b.mem_mb.cmp(&a.mem_mb).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        out
    }

    pub fn close(exe: &str) -> Result<u32, String> {
        if !list().iter().any(|a| a.exe.eq_ignore_ascii_case(exe)) {
            return Err("esa app ya no está en la lista".into());
        }
        let all = processes();
        let mut n = 0;
        for pid in pids_of(exe, &all) {
            unsafe {
                if let Ok(h) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                    if TerminateProcess(h, 1).is_ok() {
                        n += 1;
                    }
                    let _ = CloseHandle(h);
                }
            }
        }
        if n == 0 {
            Err("Windows no permitió cerrarla (¿requiere administrador?)".into())
        } else {
            Ok(n)
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub fn list() -> Vec<BgApp> {
        Vec::new()
    }
    pub fn close(_exe: &str) -> Result<u32, String> {
        Err("solo disponible en Windows".into())
    }
}

pub use imp::{close, list};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protegidos() {
        assert!(is_protected("C:\\Windows\\explorer.exe"));
        assert!(is_protected("C:\\x\\Blannn.exe"));
        assert!(!is_protected("C:\\Users\\a\\AppData\\Roaming\\Spotify\\Spotify.exe"));
    }
}

#[cfg(all(test, windows))]
mod tests_win {
    #[test]
    #[ignore = "usa el escritorio real; ejecutar con --ignored --nocapture"]
    fn lista_real() {
        for a in super::list() {
            println!("{:<28} procs={:<3} visible={}  {}", a.name, a.procs, a.visible, a.exe);
        }
    }
}
