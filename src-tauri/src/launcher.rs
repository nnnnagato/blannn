//! Lanzador: busca programas del menú Inicio y los abre desde la isla.
//!
//! El índice (nombre + destino de cada acceso directo) se construye la primera vez que se busca y
//! se queda en memoria (unos pocos KB). Solo se pueden abrir rutas que estén en ese índice.

use serde::Serialize;
use std::sync::Mutex;

#[derive(Serialize, Clone, Debug)]
pub struct Entry {
    pub name: String,
    /// Ejecutable de destino (o el propio acceso directo si no se pudo resolver).
    pub path: String,
    /// Acceso directo original: es lo que se ejecuta, así se respetan argumentos y apps de Store.
    pub lnk: String,
}

static INDEX: Mutex<Option<Vec<Entry>>> = Mutex::new(None);

#[cfg(windows)]
fn resolve(lnk: &std::path::Path) -> Option<String> {
    use windows::core::{Interface, HSTRING};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Storage::FileSystem::WIN32_FIND_DATAW;
    use windows::Win32::System::Com::{CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER, STGM_READ};
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        let pf: IPersistFile = link.cast().ok()?;
        pf.Load(&HSTRING::from(lnk.as_os_str()), STGM_READ).ok()?;
        let _ = link.Resolve(HWND::default(), 0x1 | 0x2 /* sin UI ni búsqueda lenta */);
        let mut buf = [0u16; 520];
        let mut fd = WIN32_FIND_DATAW::default();
        link.GetPath(&mut buf, &mut fd, 0).ok()?;
        let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let s = String::from_utf16_lossy(&buf[..n]);
        if s.to_lowercase().ends_with(".exe") { Some(s) } else { None }
    }
}

#[cfg(not(windows))]
fn resolve(_l: &std::path::Path) -> Option<String> {
    None
}

fn walk(dir: &std::path::Path, out: &mut Vec<Entry>, depth: u8) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            if depth < 4 {
                walk(&p, out, depth + 1);
            }
        } else if p.extension().map(|x| x.eq_ignore_ascii_case("lnk")).unwrap_or(false) {
            let name = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let low = name.to_lowercase();
            if low.contains("uninstall") || low.contains("desinstalar") || low.contains("readme") || low.contains("léeme") {
                continue;
            }
            let lnk = p.to_string_lossy().to_string();
            let path = resolve(&p).unwrap_or_else(|| lnk.clone());
            out.push(Entry { name, path, lnk });
        }
    }
}

fn build() -> Vec<Entry> {
    #[cfg(windows)]
    unsafe {
        let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
    }
    let mut out = Vec::new();
    for var in ["ProgramData", "APPDATA"] {
        if let Some(base) = std::env::var_os(var) {
            walk(&std::path::Path::new(&base).join("Microsoft/Windows/Start Menu/Programs"), &mut out, 0);
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out.dedup_by(|a, b| a.name.eq_ignore_ascii_case(&b.name));
    out
}

fn with_index<T>(f: impl FnOnce(&[Entry]) -> T) -> T {
    let mut g = INDEX.lock().unwrap_or_else(|e| e.into_inner());
    if g.is_none() {
        *g = Some(build());
    }
    f(g.as_deref().unwrap_or(&[]))
}

/// Puntuación: prefijo > inicio de palabra > subcadena > letras en orden.
fn score(name: &str, q: &str) -> Option<u32> {
    let n = name.to_lowercase();
    if n.starts_with(q) {
        return Some(100 - n.len().min(60) as u32 / 2);
    }
    if n.split(|c: char| !c.is_alphanumeric()).any(|w| w.starts_with(q)) {
        return Some(70);
    }
    if n.contains(q) {
        return Some(50);
    }
    let mut it = n.chars();
    if q.chars().all(|c| it.any(|x| x == c)) {
        return Some(20);
    }
    None
}

pub fn search(query: &str, limit: usize) -> Vec<Entry> {
    let q = query.trim().to_lowercase();
    with_index(|idx| {
        if q.is_empty() {
            return Vec::new();
        }
        let mut hits: Vec<(u32, &Entry)> = idx.iter().filter_map(|e| score(&e.name, &q).map(|s| (s, e))).collect();
        hits.sort_by(|a, b| b.0.cmp(&a.0));
        hits.into_iter().take(limit).map(|(_, e)| e.clone()).collect()
    })
}

/// Abre una entrada del índice (nunca una ruta arbitraria).
pub fn launch(lnk: &str) -> Result<(), String> {
    let ok = with_index(|idx| idx.iter().any(|e| e.lnk.eq_ignore_ascii_case(lnk)));
    if !ok {
        return Err("no está en el índice del menú Inicio".into());
    }
    crate::apps::launch(lnk, "")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn puntua() {
        assert!(score("Spotify", "spo") > score("My Spotify", "spo"));
        assert!(score("Visual Studio Code", "code").is_some());
        assert!(score("Visual Studio Code", "vsc").is_some());
        assert!(score("Spotify", "zz").is_none());
    }
}
