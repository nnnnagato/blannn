//! Historial del portapapeles (solo texto, solo en memoria).
//!
//! Un hilo mira `GetClipboardSequenceNumber` cada ~700 ms (una llamada trivial al sistema) y solo
//! lee el contenido cuando cambia. No se guarda nada en disco, se ignoran los textos marcados por
//! gestores de contraseñas ("ExcludeClipboardContentFromMonitorProcessing") y el historial tiene
//! un máximo de entradas y de tamaño por entrada.

use serde::Serialize;
use std::sync::Mutex;

pub const MAX_ITEMS: usize = 25;
pub const MAX_CHARS: usize = 20_000;

#[derive(Serialize, Clone, Debug)]
pub struct Clip {
    pub id: u64,
    pub text: String,
    pub pinned: bool,
}

#[derive(Default)]
pub struct History {
    items: Mutex<(u64, Vec<Clip>)>,
}

pub static HISTORY: History = History { items: Mutex::new((0, Vec::new())) };

/// Hilo que vigila el portapapeles. Se llama una sola vez al arrancar.
pub fn start() {
    let _ = std::thread::Builder::new().name("clipboard".into()).spawn(|| {
        let mut last = sys::sequence();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(700));
            let now = sys::sequence();
            if now != last {
                last = now;
                if let Some(t) = sys::read_text() {
                    HISTORY.push(t);
                }
            }
        }
    });
}

impl History {
    pub fn push(&self, text: String) {
        let t = text.trim_end_matches('\0').to_string();
        if t.trim().is_empty() || t.chars().count() > MAX_CHARS {
            return;
        }
        let mut g = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let pinned = g.1.iter().find(|c| c.text == t).map(|c| c.pinned).unwrap_or(false);
        g.1.retain(|c| c.text != t);
        g.0 += 1;
        let id = g.0;
        g.1.insert(0, Clip { id, text: t, pinned });
        // Se descartan las más antiguas no fijadas.
        while g.1.len() > MAX_ITEMS {
            match g.1.iter().rposition(|c| !c.pinned) {
                Some(i) => {
                    g.1.remove(i);
                }
                None => break,
            }
        }
    }
    pub fn list(&self) -> Vec<Clip> {
        let g = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let mut v = g.1.clone();
        v.sort_by_key(|c| !c.pinned); // estable: las fijadas primero
        v
    }
    pub fn get(&self, id: u64) -> Option<String> {
        self.items.lock().unwrap_or_else(|e| e.into_inner()).1.iter().find(|c| c.id == id).map(|c| c.text.clone())
    }
    pub fn toggle_pin(&self, id: u64) {
        if let Some(c) = self.items.lock().unwrap_or_else(|e| e.into_inner()).1.iter_mut().find(|c| c.id == id) {
            c.pinned = !c.pinned;
        }
    }
    pub fn remove(&self, id: u64) {
        self.items.lock().unwrap_or_else(|e| e.into_inner()).1.retain(|c| c.id != id);
    }
    pub fn clear(&self) {
        self.items.lock().unwrap_or_else(|e| e.into_inner()).1.retain(|c| c.pinned);
    }
}

#[cfg(windows)]
pub mod sys {
    use windows::core::w;
    use windows::Win32::Foundation::{HANDLE, HGLOBAL};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable,
        OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    const CF_UNICODETEXT: u32 = 13;

    pub fn sequence() -> u32 {
        unsafe { GetClipboardSequenceNumber() }
    }

    /// Texto actual; `None` si no hay texto, está bloqueado o es sensible.
    pub fn read_text() -> Option<String> {
        unsafe {
            let excl = RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
            if excl != 0 && IsClipboardFormatAvailable(excl).is_ok() {
                return None;
            }
            if IsClipboardFormatAvailable(CF_UNICODETEXT).is_err() || OpenClipboard(None).is_err() {
                return None;
            }
            let mut out = None;
            if let Ok(h) = GetClipboardData(CF_UNICODETEXT) {
                let g = HGLOBAL(h.0);
                let p = GlobalLock(g) as *const u16;
                if !p.is_null() {
                    let mut n = 0;
                    while n < super::MAX_CHARS * 2 && *p.add(n) != 0 {
                        n += 1;
                    }
                    out = Some(String::from_utf16_lossy(std::slice::from_raw_parts(p, n)));
                    let _ = GlobalUnlock(g);
                }
            }
            let _ = CloseClipboard();
            out
        }
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let g = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2).map_err(|e| e.to_string())?;
            let p = GlobalLock(g) as *mut u16;
            if p.is_null() {
                return Err("memoria no disponible".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), p, wide.len());
            let _ = GlobalUnlock(g);
            OpenClipboard(None).map_err(|e| e.to_string())?;
            let _ = EmptyClipboard();
            let r = SetClipboardData(CF_UNICODETEXT, Some(HANDLE(g.0)));
            let _ = CloseClipboard();
            r.map(|_| ()).map_err(|e| e.to_string())
        }
    }
}

#[cfg(not(windows))]
pub mod sys {
    pub fn sequence() -> u32 {
        0
    }
    pub fn read_text() -> Option<String> {
        None
    }
    pub fn write_text(_t: &str) -> Result<(), String> {
        Err("solo disponible en Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn historial() {
        let h = History::default();
        h.push("a".into());
        h.push("b".into());
        h.push("a".into());
        h.push("   ".into());
        let l = h.list();
        assert_eq!(l.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        h.toggle_pin(l[1].id);
        h.push("c".into());
        assert_eq!(h.list()[0].text, "b"); // fijada primero
        for i in 0..40 {
            h.push(format!("x{i}"));
        }
        assert!(h.list().len() <= MAX_ITEMS);
        assert!(h.list().iter().any(|c| c.text == "b")); // la fijada sobrevive
        h.clear();
        assert_eq!(h.list().len(), 1);
    }
}
