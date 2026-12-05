//! Estado del sistema y controles rápidos: CPU / RAM / batería, radios (Wi-Fi, Bluetooth),
//! brillo del monitor (DDC/CI) y mezclador de volumen por aplicación (sesiones WASAPI).
//!
//! Todo se consulta solo cuando la interfaz lo pide (nada corre en segundo plano).

use serde::Serialize;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Battery {
    pub pct: u8,
    pub charging: bool,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Stats {
    /// Uso de CPU 0–1 desde la lectura anterior.
    pub cpu: f32,
    /// Memoria en uso 0–1.
    pub ram: f32,
    pub battery: Option<Battery>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Radios {
    pub wifi: Option<bool>,
    pub bluetooth: Option<bool>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct MixerApp {
    pub exe: String,
    pub name: String,
    pub volume: f32,
    pub muted: bool,
}

/// Normaliza el nombre de un .exe para comparar ("C:\\X\\Chrome.EXE" → "chrome.exe").
#[cfg_attr(not(windows), allow(dead_code))]
fn key(exe: &str) -> String {
    exe.rsplit(['\\', '/']).next().unwrap_or(exe).to_lowercase()
}

/// "Spotify.exe" / "C:\x\Chrome.exe" / "Microsoft.ZuneMusic_8wek!App" → "spotify" / "chrome" / "app".
#[cfg_attr(not(windows), allow(dead_code))]
fn media_stem(id: &str) -> String {
    let base = id.rsplit(['\\', '/', '!']).next().unwrap_or(id).to_lowercase();
    base.strip_suffix(".exe").unwrap_or(&base).to_string()
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::sync::Mutex;
    use windows::core::{Interface, BOOL};
    use windows::Devices::Radios::{Radio, RadioKind, RadioState};
    use windows::Win32::Devices::Display::{
        DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
        GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
    };
    use windows::Win32::Foundation::{FILETIME, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR};
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    use windows::Win32::Media::Audio::{
        eMultimedia, eRender, AudioSessionStateExpired, IAudioSessionControl2, IAudioSessionManager2,
        IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::GetSystemTimes;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    // ───────── CPU / RAM / batería ─────────

    static LAST_CPU: Mutex<Option<(u64, u64)>> = Mutex::new(None);

    fn ft(f: FILETIME) -> u64 {
        ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
    }

    pub fn stats() -> Stats {
        let mut idle = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let mut cpu = 0.0f32;
        if unsafe { GetSystemTimes(Some(&mut idle as *mut FILETIME), Some(&mut kernel as *mut FILETIME), Some(&mut user as *mut FILETIME)) }.is_ok() {
            let (i, total) = (ft(idle), ft(kernel) + ft(user)); // el tiempo de núcleo incluye el inactivo
            let mut last = LAST_CPU.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((pi, pt)) = *last {
                if total > pt {
                    let dt = (total - pt) as f64;
                    let di = i.saturating_sub(pi) as f64;
                    cpu = (1.0 - di / dt).clamp(0.0, 1.0) as f32;
                }
            }
            *last = Some((i, total));
        }
        let mut mem = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        let ram = if unsafe { GlobalMemoryStatusEx(&mut mem) }.is_ok() { mem.dwMemoryLoad as f32 / 100.0 } else { 0.0 };
        let mut p = SYSTEM_POWER_STATUS::default();
        let battery = if unsafe { GetSystemPowerStatus(&mut p) }.is_ok() && p.BatteryFlag != 128 && p.BatteryLifePercent <= 100 {
            Some(Battery { pct: p.BatteryLifePercent, charging: p.ACLineStatus == 1 })
        } else {
            None
        };
        Stats { cpu, ram, battery }
    }

    // ───────── radios ─────────

    fn radios_list() -> Vec<Radio> {
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let _ = Radio::RequestAccessAsync().and_then(|o| o.join());
        let Ok(list) = Radio::GetRadiosAsync().and_then(|o| o.join()) else { return Vec::new() };
        let n = list.Size().unwrap_or(0);
        (0..n).filter_map(|i| list.GetAt(i).ok()).collect()
    }

    pub fn radios() -> Radios {
        let mut out = Radios::default();
        for r in radios_list() {
            let on = r.State().map(|s| s == RadioState::On).unwrap_or(false);
            match r.Kind() {
                Ok(RadioKind::WiFi) => out.wifi = Some(out.wifi.unwrap_or(false) || on),
                Ok(RadioKind::Bluetooth) => out.bluetooth = Some(out.bluetooth.unwrap_or(false) || on),
                _ => {}
            }
        }
        out
    }

    pub fn set_radio(kind: &str, on: bool) -> Result<Radios, String> {
        let want = match kind {
            "wifi" => RadioKind::WiFi,
            "bluetooth" => RadioKind::Bluetooth,
            _ => return Err("radio desconocida".into()),
        };
        let mut done = false;
        for r in radios_list() {
            if r.Kind().map(|k| k == want).unwrap_or(false) {
                r.SetStateAsync(if on { RadioState::On } else { RadioState::Off })
                    .and_then(|o| o.join())
                    .map_err(|e| format!("radio: {e}"))?;
                done = true;
            }
        }
        if !done {
            return Err("no hay esa radio".into());
        }
        Ok(radios())
    }

    // ───────── brillo (DDC/CI) ─────────

    unsafe extern "system" fn collect_monitor(h: HMONITOR, _dc: HDC, _r: *mut RECT, lparam: LPARAM) -> BOOL {
        // SAFETY: `lparam` apunta al Vec que `for_each_physical` mantiene vivo durante la llamada.
        let v = unsafe { &mut *(lparam.0 as *mut Vec<isize>) };
        v.push(h.0 as isize);
        BOOL(1)
    }

    /// Llama a `f` por cada monitor físico que acepta DDC/CI.
    fn for_each_physical(mut f: impl FnMut(&PHYSICAL_MONITOR)) {
        let mut handles: Vec<isize> = Vec::new();
        unsafe {
            let _ = EnumDisplayMonitors(None, None, Some(collect_monitor), LPARAM(&mut handles as *mut Vec<isize> as isize));
            for h in handles {
                let hm = HMONITOR(h as *mut std::ffi::c_void);
                let mut n = 0u32;
                if GetNumberOfPhysicalMonitorsFromHMONITOR(hm, &mut n).is_err() || n == 0 {
                    continue;
                }
                let mut mons: Vec<PHYSICAL_MONITOR> = (0..n).map(|_| PHYSICAL_MONITOR::default()).collect();
                if GetPhysicalMonitorsFromHMONITOR(hm, &mut mons).is_err() {
                    continue;
                }
                for m in &mons {
                    f(m);
                }
                let _ = DestroyPhysicalMonitors(&mons);
            }
        }
    }

    /// Brillo 0–100 del primer monitor que lo soporta.
    pub fn brightness_get() -> Option<u32> {
        let mut out = None;
        for_each_physical(|m| {
            if out.is_some() {
                return;
            }
            let (mut min, mut cur, mut max) = (0u32, 0u32, 0u32);
            let handle = m.hPhysicalMonitor;
            if unsafe { GetMonitorBrightness(handle, &mut min, &mut cur, &mut max) } != 0 && max > min {
                out = Some(((cur.saturating_sub(min)) * 100 / (max - min)).min(100));
            }
        });
        out
    }

    /// Fija el brillo (0–100) en todos los monitores compatibles.
    pub fn brightness_set(pct: u32) -> bool {
        let pct = pct.min(100);
        let mut any = false;
        for_each_physical(|m| {
            let (mut min, mut cur, mut max) = (0u32, 0u32, 0u32);
            let handle = m.hPhysicalMonitor;
            if unsafe { GetMonitorBrightness(handle, &mut min, &mut cur, &mut max) } != 0 && max > min {
                let v = min + (max - min) * pct / 100;
                if unsafe { SetMonitorBrightness(handle, v) } != 0 {
                    any = true;
                }
            }
        });
        any
    }

    // ───────── mezclador por app ─────────

    /// Sesiones de audio (activas o en pausa, como el mezclador de Windows) del dispositivo de salida: `(exe, control de volumen)`.
    fn sessions() -> Vec<(String, ISimpleAudioVolume, f32)> {
        let mut out = Vec::new();
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let en: IMMDeviceEnumerator = match CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) {
                Ok(e) => e,
                Err(_) => return out,
            };
            let Ok(dev) = en.GetDefaultAudioEndpoint(eRender, eMultimedia) else { return out };
            let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { return out };
            let Ok(list) = mgr.GetSessionEnumerator() else { return out };
            let n = list.GetCount().unwrap_or(0);
            for i in 0..n {
                let Ok(ctl) = list.GetSession(i) else { continue };
                if ctl.GetState().map(|s| s == AudioSessionStateExpired).unwrap_or(true) {
                    continue;
                }
                let Ok(c2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                if c2.IsSystemSoundsSession().0 == 0 {
                    continue; // S_OK = sonidos del sistema
                }
                let Ok(pid) = c2.GetProcessId() else { continue };
                let Some(exe) = crate::apps::exe_of(pid) else { continue };
                if let Ok(vol) = ctl.cast::<ISimpleAudioVolume>() {
                    let peak = ctl.cast::<IAudioMeterInformation>().and_then(|m| m.GetPeakValue()).unwrap_or(0.0);
                    out.push((exe, vol, peak));
                }
            }
        }
        out
    }

    pub fn mixer() -> Vec<MixerApp> {
        let mut out: Vec<MixerApp> = Vec::new();
        for (exe, vol, _) in sessions() {
            let k = key(&exe);
            if out.iter().any(|a| key(&a.exe) == k) {
                continue; // varias sesiones del mismo programa (p. ej. un navegador): una sola fila
            }
            let (volume, muted) = unsafe { (vol.GetMasterVolume().unwrap_or(1.0), vol.GetMute().map(|b| b.as_bool()).unwrap_or(false)) };
            out.push(MixerApp { name: crate::apps::short_name(&exe), exe, volume, muted });
        }
        out
    }

    /// Sesión de audio que corresponde a la fuente multimedia (`Spotify.exe`, `Chrome`, `MSEdge`…).
    /// Si el nombre no coincide (p. ej. Firefox usa un identificador opaco) se toma la que está sonando.
    pub fn mixer_for(app_id: &str) -> Option<MixerApp> {
        let want = media_stem(app_id);
        let ss = sessions();
        let by_name = if want.len() >= 3 {
            ss.iter().find(|(e, _, _)| {
                let stem = media_stem(e);
                stem == want || stem.starts_with(&want) || want.starts_with(&stem)
            })
        } else {
            None
        };
        let best = by_name.or_else(|| {
            ss.iter()
                .filter(|(_, _, p)| *p > 0.001)
                .max_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal))
        })?;
        let (volume, muted) = unsafe { (best.1.GetMasterVolume().unwrap_or(1.0), best.1.GetMute().map(|b| b.as_bool()).unwrap_or(false)) };
        Some(MixerApp { name: crate::apps::short_name(&best.0), exe: best.0.clone(), volume, muted })
    }

    pub fn mixer_set(exe: &str, volume: Option<f32>, muted: Option<bool>) {
        let k = key(exe);
        for (e, vol, _) in sessions() {
            if key(&e) != k {
                continue;
            }
            unsafe {
                if let Some(v) = volume {
                    let _ = vol.SetMasterVolume(v.clamp(0.0, 1.0), std::ptr::null());
                }
                if let Some(m) = muted {
                    let _ = vol.SetMute(m, std::ptr::null());
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub fn stats() -> Stats {
        Stats::default()
    }
    pub fn radios() -> Radios {
        Radios::default()
    }
    pub fn set_radio(_kind: &str, _on: bool) -> Result<Radios, String> {
        Err("solo disponible en Windows".into())
    }
    pub fn brightness_get() -> Option<u32> {
        None
    }
    pub fn brightness_set(_pct: u32) -> bool {
        false
    }
    pub fn mixer() -> Vec<MixerApp> {
        Vec::new()
    }
    pub fn mixer_set(_exe: &str, _volume: Option<f32>, _muted: Option<bool>) {}
    pub fn mixer_for(_app_id: &str) -> Option<MixerApp> {
        None
    }
}

pub use imp::{brightness_get, brightness_set, mixer, mixer_for, mixer_set, radios, set_radio, stats};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raiz_de_fuente_multimedia() {
        assert_eq!(media_stem("Spotify.exe"), "spotify");
        assert_eq!(media_stem("C:\\Apps\\Chrome.EXE"), "chrome");
        assert_eq!(media_stem("MSEdge"), "msedge");
    }

    #[test]
    fn clave_de_exe() {
        assert_eq!(key("C:\\Program Files\\Google\\Chrome\\Application\\Chrome.EXE"), "chrome.exe");
        assert_eq!(key("spotify.exe"), "spotify.exe");
    }
}
