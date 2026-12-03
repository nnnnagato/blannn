//! Reemplazo de la barra de tareas de Windows (todos los monitores).
//!
//! * Pone la barra nativa en "ocultar automáticamente" (así libera su franja del área
//!   de trabajo) y la mantiene oculta con un vigilante ligero (cada 400 ms).
//! * Reserva una franja inferior por monitor (AppBar) para que las ventanas maximizadas
//!   no queden por debajo del dock.
//! * Se deshace al salir, al desactivarlo y, tras un cierre brusco, al volver a arrancar
//!   (archivo-bandera con el estado original de la barra).
//!
//! Salvavidas manual: `scripts\restaurar-barra.cmd`.

use std::path::PathBuf;

/// Alto (px lógicos) de la franja que se reserva por monitor para el dock.
pub const DOCK_RESERVE: f64 = 58.0;

/// Una ventana overlay con su monitor completo, en px físicos.
#[derive(Clone, Debug)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Bar {
    pub hwnd: isize,
    pub left: i32,
    pub right: i32,
    pub bottom: i32,
    pub reserve: i32,
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn flag_path() -> PathBuf {
    crate::config::data_dir().join("taskbar-restore.flag")
}

pub use imp::{apply, recover_after_crash, restore, start_menu};

#[cfg(windows)]
mod imp {
    use super::{flag_path, Bar};
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use windows::core::{w, BOOL, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VK_LWIN};
    use windows::Win32::UI::Shell::{
        SHAppBarMessage, ABE_BOTTOM, ABM_GETSTATE, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS,
        ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowW, GetClassNameW, IsWindowVisible, ShowWindow, SW_HIDE, SW_SHOWNA,
    };

    static ACTIVE: AtomicBool = AtomicBool::new(false);
    static WATCHER: AtomicBool = AtomicBool::new(false);
    static REG: Mutex<Vec<isize>> = Mutex::new(Vec::new());

    const CALLBACK_MSG: u32 = 0x8000 + 77; // WM_APP + 77 (nadie lo atiende; es inofensivo)

    fn hwnd_of(h: isize) -> HWND {
        HWND(h as *mut c_void)
    }

    fn abd(hwnd: isize) -> APPBARDATA {
        APPBARDATA {
            cbSize: std::mem::size_of::<APPBARDATA>() as u32,
            hWnd: hwnd_of(hwnd),
            ..Default::default()
        }
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let out = unsafe { &mut *(lparam.0 as *mut Vec<isize>) };
        let mut buf = [0u16; 64];
        let n = unsafe { GetClassNameW(hwnd, &mut buf) };
        if n > 0 {
            let cls = String::from_utf16_lossy(&buf[..(n as usize).min(64)]);
            if cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" {
                out.push(hwnd.0 as isize);
            }
        }
        BOOL(1)
    }

    fn taskbars() -> Vec<isize> {
        let mut v: Vec<isize> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(collect), LPARAM(&mut v as *mut Vec<isize> as isize));
        }
        v
    }

    fn primary_taskbar() -> isize {
        unsafe {
            FindWindowW(w!("Shell_TrayWnd"), PCWSTR::null())
                .map(|h| h.0 as isize)
                .unwrap_or(0)
        }
    }

    fn taskbar_state() -> usize {
        let mut d = abd(primary_taskbar());
        unsafe { SHAppBarMessage(ABM_GETSTATE, &mut d) }
    }

    fn set_taskbar_state(state: usize) {
        let mut d = abd(primary_taskbar());
        d.lParam = LPARAM(state as isize);
        unsafe {
            SHAppBarMessage(ABM_SETSTATE, &mut d);
        }
    }

    fn hide_taskbars() {
        for t in taskbars() {
            let h = hwnd_of(t);
            unsafe {
                if IsWindowVisible(h).as_bool() {
                    let _ = ShowWindow(h, SW_HIDE);
                }
            }
        }
    }

    fn show_taskbars() {
        for t in taskbars() {
            unsafe {
                let _ = ShowWindow(hwnd_of(t), SW_SHOWNA);
            }
        }
    }

    fn start_watcher() {
        if WATCHER.swap(true, Ordering::SeqCst) {
            return;
        }
        let _ = std::thread::Builder::new()
            .name("blannn-taskbar-watch".into())
            .spawn(|| {
                let mut tick = 0u32;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(400));
                    if !ACTIVE.load(Ordering::SeqCst) {
                        continue;
                    }
                    hide_taskbars();
                    tick += 1;
                    // Cada ~2 s: si Explorer reinició y perdió el modo, lo restablece.
                    if tick % 5 == 0 {
                        let s = taskbar_state();
                        if s & (ABS_AUTOHIDE as usize) == 0 {
                            set_taskbar_state(s | ABS_AUTOHIDE as usize);
                        }
                    }
                }
            });
    }

    /// Activa (o desactiva) el reemplazo. Es idempotente: se puede llamar tras cada cambio de monitores.
    pub fn apply(replace: bool, bars: &[Bar]) {
        if !replace {
            restore();
            return;
        }
        if !ACTIVE.swap(true, Ordering::SeqCst) {
            // Guardamos el estado original solo si no hay bandera (si la hay, viene de un cierre brusco
            // y ya contiene el estado verdadero).
            if !flag_path().exists() {
                let _ = std::fs::write(flag_path(), taskbar_state().to_string());
            }
            set_taskbar_state(taskbar_state() | ABS_AUTOHIDE as usize);
            hide_taskbars();
            start_watcher();
        }

        let mut reg = REG.lock().unwrap_or_else(|e| e.into_inner());
        for b in bars {
            let mut d = abd(b.hwnd);
            if !reg.contains(&b.hwnd) {
                d.uCallbackMessage = CALLBACK_MSG;
                if unsafe { SHAppBarMessage(ABM_NEW, &mut d) } == 0 {
                    continue;
                }
                reg.push(b.hwnd);
            }
            d.uEdge = ABE_BOTTOM;
            d.rc = RECT {
                left: b.left,
                top: b.bottom - b.reserve,
                right: b.right,
                bottom: b.bottom,
            };
            unsafe {
                SHAppBarMessage(ABM_QUERYPOS, &mut d);
            }
            d.rc.top = d.rc.bottom - b.reserve;
            unsafe {
                SHAppBarMessage(ABM_SETPOS, &mut d);
            }
        }
        // Ventanas que ya no existen: se liberan.
        let gone: Vec<isize> = reg
            .iter()
            .copied()
            .filter(|h| !bars.iter().any(|b| b.hwnd == *h))
            .collect();
        for h in gone {
            let mut d = abd(h);
            unsafe {
                SHAppBarMessage(ABM_REMOVE, &mut d);
            }
            reg.retain(|x| *x != h);
        }
    }

    /// Devuelve la barra de Windows a como estaba.
    pub fn restore() {
        let was_active = ACTIVE.swap(false, Ordering::SeqCst);
        {
            let mut reg = REG.lock().unwrap_or_else(|e| e.into_inner());
            for h in reg.drain(..) {
                let mut d = abd(h);
                unsafe {
                    SHAppBarMessage(ABM_REMOVE, &mut d);
                }
            }
        }
        if was_active || flag_path().exists() {
            let orig = std::fs::read_to_string(flag_path())
                .ok()
                .and_then(|s| s.trim().parse::<usize>().ok())
                .unwrap_or(0);
            set_taskbar_state(orig);
            show_taskbars();
            let _ = std::fs::remove_file(flag_path());
        }
    }

    /// Si la app se cerró de golpe con el reemplazo activo, deja la barra como estaba.
    pub fn recover_after_crash() {
        if flag_path().exists() {
            restore();
        }
    }

    /// Abre el menú Inicio (tecla Windows).
    pub fn start_menu() {
        unsafe {
            keybd_event(VK_LWIN.0 as u8, 0, KEYBD_EVENT_FLAGS(0), 0);
            keybd_event(VK_LWIN.0 as u8, 0, KEYEVENTF_KEYUP, 0);
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Bar;
    pub fn apply(_replace: bool, _bars: &[Bar]) {}
    pub fn restore() {}
    pub fn recover_after_crash() {}
    pub fn start_menu() {}
}
