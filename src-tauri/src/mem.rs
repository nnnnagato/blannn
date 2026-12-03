//! Recorte periódico de memoria (working set).
//!
//! WebView2 reparte su trabajo en varios procesos hijos (`msedgewebview2.exe`).
//! Cuando la isla está en reposo, Windows puede devolver al sistema las páginas
//! que no se están usando: `EmptyWorkingSet` las marca como candidatas y la RAM
//! «privada en uso» baja de golpe. Si se vuelven a necesitar, se recargan solas.
//! Solo se tocan este proceso y sus descendientes directos.

#[cfg(windows)]
mod imp {
    use std::time::Duration;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
    use windows::Win32::System::Threading::{GetCurrentProcess, GetCurrentProcessId, OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_SET_QUOTA};

    /// Pares (pid, ppid) de todos los procesos.
    fn procesos() -> Vec<(u32, u32)> {
        let mut out = Vec::new();
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snap, &mut e).is_ok() {
                loop {
                    out.push((e.th32ProcessID, e.th32ParentProcessID));
                    if Process32NextW(snap, &mut e).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        out
    }

    /// Este proceso y todos sus descendientes.
    fn familia() -> Vec<u32> {
        let yo = unsafe { GetCurrentProcessId() };
        let todos = procesos();
        let mut fam = vec![yo];
        let mut i = 0;
        while i < fam.len() {
            let p = fam[i];
            for &(pid, ppid) in &todos {
                if ppid == p && !fam.contains(&pid) {
                    fam.push(pid);
                }
            }
            i += 1;
        }
        fam
    }

    fn recortar() {
        let yo = unsafe { GetCurrentProcessId() };
        for pid in familia() {
            unsafe {
                if pid == yo {
                    let _ = EmptyWorkingSet(GetCurrentProcess());
                } else if let Ok(h) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION, false, pid) {
                    let h: HANDLE = h;
                    let _ = EmptyWorkingSet(h);
                    let _ = CloseHandle(h);
                }
            }
        }
    }

    pub fn iniciar() {
        let _ = std::thread::Builder::new().name("blannn-mem".into()).spawn(|| {
            std::thread::sleep(Duration::from_secs(10));
            loop {
                recortar();
                std::thread::sleep(Duration::from_secs(60));
            }
        });
    }
}

#[cfg(windows)]
pub use imp::iniciar;

#[cfg(not(windows))]
pub fn iniciar() {}
