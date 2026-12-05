//! Dispositivos de audio de salida (listar / cambiar el predeterminado).
//!
//! Solo consulta cuando la interfaz lo pide; no hay hilos ni temporizadores propios.

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct OutDevice {
    pub id: String,
    pub name: String,
    pub default: bool,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::{IUnknown, Interface, GUID, HRESULT, IUnknown_Vtbl, PCWSTR};
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::{
        eCommunications, eConsole, eMultimedia, eRender, ERole, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PropVariantToStringAlloc};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};

    // ───────── salidas de audio ─────────

    fn dev_id(d: &IMMDevice) -> Option<String> {
        unsafe {
            let p = d.GetId().ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as *const core::ffi::c_void));
            s
        }
    }

    fn dev_name(d: &IMMDevice) -> Option<String> {
        unsafe {
            let ps = d.OpenPropertyStore(STGM_READ).ok()?;
            let mut pv = ps.GetValue(&PKEY_Device_FriendlyName).ok()?;
            let out = PropVariantToStringAlloc(&pv).ok().and_then(|p| {
                let s = p.to_string().ok();
                CoTaskMemFree(Some(p.0 as *const core::ffi::c_void));
                s
            });
            let _ = PropVariantClear(&mut pv);
            out
        }
    }

    pub fn outputs() -> Vec<OutDevice> {
        let mut out = Vec::new();
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let en: IMMDeviceEnumerator = match CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) {
                Ok(e) => e,
                Err(_) => return out,
            };
            let default = en.GetDefaultAudioEndpoint(eRender, eMultimedia).ok().and_then(|d| dev_id(&d));
            let Ok(col) = en.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else { return out };
            for i in 0..col.GetCount().unwrap_or(0) {
                let Ok(d) = col.Item(i) else { continue };
                let Some(id) = dev_id(&d) else { continue };
                let name = dev_name(&d).unwrap_or_else(|| id.clone());
                let is_default = default.as_deref() == Some(id.as_str());
                out.push(OutDevice { id, name, default: is_default });
            }
        }
        out
    }

    /// IPolicyConfig (no documentada, pero es lo que usan SoundSwitch / EarTrumpet en Windows 10 y 11).
    /// Solo declaramos hasta `SetDefaultEndpoint`; los demás métodos son relleno de la tabla virtual.
    #[repr(C)]
    struct PolicyConfigVtbl {
        base: IUnknown_Vtbl,
        _methods: [usize; 10],
        set_default_endpoint: unsafe extern "system" fn(this: *mut core::ffi::c_void, id: PCWSTR, role: ERole) -> HRESULT,
    }

    const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_POLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    pub fn set_output(id: &str) -> Result<(), String> {
        if id.is_empty() || id.len() > 256 {
            return Err("id de dispositivo no válido".into());
        }
        // Solo ids que existan ahora mismo (nada que el frontend invente).
        if !outputs().iter().any(|d| d.id == id) {
            return Err("el dispositivo ya no está disponible".into());
        }
        let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let unk: IUnknown = CoCreateInstance(&CLSID_POLICY_CONFIG, None, CLSCTX_ALL).map_err(|e| format!("no se pudo abrir la política de audio: {e}"))?;
            let mut raw: *mut core::ffi::c_void = std::ptr::null_mut();
            unk.query(&IID_POLICY_CONFIG, &mut raw).ok().map_err(|e| format!("política de audio no compatible: {e}"))?;
            if raw.is_null() {
                return Err("política de audio no disponible".into());
            }
            // Toma posesión del puntero para liberarlo al salir.
            let owner = IUnknown::from_raw(raw);
            let vtbl = *(raw as *const *const PolicyConfigVtbl);
            let mut err: Option<String> = None;
            for role in [eConsole, eMultimedia, eCommunications] {
                let hr = ((*vtbl).set_default_endpoint)(raw, PCWSTR(wide.as_ptr()), role);
                if hr.is_err() {
                    err = Some(format!("Windows rechazó el cambio ({hr:?})"));
                }
            }
            drop(owner);
            match err {
                Some(e) => Err(e),
                None => Ok(()),
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub fn outputs() -> Vec<OutDevice> {
        Vec::new()
    }
    pub fn set_output(_id: &str) -> Result<(), String> {
        Err("solo en Windows".into())
    }
}

pub use imp::{outputs, set_output};
