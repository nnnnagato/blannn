//! Dispositivos de audio de salida (listar / cambiar el predeterminado) y batería de los
//! dispositivos inalámbricos (Bluetooth: auriculares, mouse, teclado, mandos…).
//!
//! Solo consulta cuando la interfaz lo pide; no hay hilos ni temporizadores propios.
//! La batería sale de lo que Windows ya conoce del dispositivo (propiedad de Bluetooth del nodo PnP);
//! los receptores USB propietarios (p. ej. Logitech Unifying) no la publican y no aparecen.

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct OutDevice {
    pub id: String,
    pub name: String,
    pub default: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Wireless {
    pub id: String,
    pub name: String,
    /// "audio" | "mouse" | "keyboard" | "gamepad" | "other" (deducido del nombre).
    pub kind: String,
    pub battery: u8,
    /// None si Windows no informa del estado de conexión.
    pub connected: Option<bool>,
}

/// Tipo de dispositivo según su nombre (Windows no lo expone de forma fiable para Bluetooth).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn guess_kind(name: &str) -> &'static str {
    let n = name.to_lowercase();
    let has = |ws: &[&str]| ws.iter().any(|w| n.contains(w));
    if has(&["mouse", "ratón", "raton", "trackball", "mx master", "mx anywhere"]) {
        "mouse"
    } else if has(&["keyboard", "teclado", "keys", "k380", "mx keys"]) {
        "keyboard"
    } else if has(&["controller", "gamepad", "mando", "xbox", "dualsense", "dualshock", "joy-con", "pro controller"]) {
        "gamepad"
    } else if has(&["headphone", "headset", "earbuds", "earphone", "buds", "airpods", "auricular", "audífono", "audifono", "wh-", "wf-", "speaker", "altavoz", "soundcore", "jabra", "galaxy buds", "hands-free", "manos libres"]) {
        "audio"
    } else {
        "other"
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::{IUnknown, Interface, GUID, HRESULT, IUnknown_Vtbl, PCWSTR};
    use windows::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_DevNode_PropertyW, CM_Get_Device_ID_ListW, CM_Get_Device_ID_List_SizeW, CM_Locate_DevNodeW,
        CM_GETIDLIST_FILTER_PRESENT, CM_LOCATE_DEVNODE_NORMAL, CR_SUCCESS,
    };
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Devices::Properties::{
        DEVPKEY_Device_FriendlyName, DEVPKEY_NAME, DEVPROPTYPE, DEVPROP_TYPE_BOOLEAN, DEVPROP_TYPE_BYTE, DEVPROP_TYPE_STRING,
    };
    use windows::Win32::Foundation::DEVPROPKEY;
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

    // ───────── batería de dispositivos inalámbricos ─────────

    /// {104EA319-6EE2-4701-BD47-8DDBF425BBE5}, 2 → nivel de batería (0–100) que Windows guarda de los dispositivos Bluetooth.
    const KEY_BATTERY: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5), pid: 2 };
    /// {83DA6326-97A6-4088-9453-A1923F573B29}, 15 → ¿conectado ahora?
    const KEY_CONNECTED: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x83da6326_97a6_4088_9453_a1923f573b29), pid: 15 };

    fn prop_byte(dn: u32, key: &DEVPROPKEY, want: DEVPROPTYPE) -> Option<u8> {
        let mut ty = DEVPROPTYPE(0);
        let mut buf = [0u8; 4];
        let mut size = buf.len() as u32;
        let r = unsafe { CM_Get_DevNode_PropertyW(dn, key, &mut ty, Some(buf.as_mut_ptr()), &mut size, 0) };
        (r == CR_SUCCESS && ty == want).then_some(buf[0])
    }

    fn prop_string(dn: u32, key: &DEVPROPKEY) -> Option<String> {
        let mut ty = DEVPROPTYPE(0);
        let mut size = 0u32;
        unsafe {
            let _ = CM_Get_DevNode_PropertyW(dn, key, &mut ty, None, &mut size, 0);
        }
        if size < 2 || size > 4096 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        let r = unsafe { CM_Get_DevNode_PropertyW(dn, key, &mut ty, Some(buf.as_mut_ptr()), &mut size, 0) };
        if r != CR_SUCCESS || ty != DEVPROP_TYPE_STRING {
            return None;
        }
        let wide: Vec<u16> = buf[..size as usize].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&c| c != 0).collect();
        let s = String::from_utf16_lossy(&wide);
        (!s.is_empty()).then_some(s)
    }

    pub fn wireless() -> Vec<Wireless> {
        let mut out: Vec<Wireless> = Vec::new();
        let mut len = 0u32;
        if unsafe { CM_Get_Device_ID_List_SizeW(&mut len, PCWSTR::null(), CM_GETIDLIST_FILTER_PRESENT) } != CR_SUCCESS || len == 0 {
            return out;
        }
        let mut buf = vec![0u16; len as usize];
        if unsafe { CM_Get_Device_ID_ListW(PCWSTR::null(), &mut buf, CM_GETIDLIST_FILTER_PRESENT) } != CR_SUCCESS {
            return out;
        }
        for id in buf.split(|&c| c == 0).filter(|s| !s.is_empty()) {
            let mut z: Vec<u16> = id.to_vec();
            z.push(0);
            let mut dn = 0u32;
            if unsafe { CM_Locate_DevNodeW(&mut dn, PCWSTR(z.as_ptr()), CM_LOCATE_DEVNODE_NORMAL) } != CR_SUCCESS {
                continue;
            }
            let Some(battery) = prop_byte(dn, &KEY_BATTERY, DEVPROP_TYPE_BYTE) else { continue };
            if battery > 100 {
                continue;
            }
            let Some(name) = prop_string(dn, &DEVPKEY_Device_FriendlyName).or_else(|| prop_string(dn, &DEVPKEY_NAME)) else { continue };
            let connected = prop_byte(dn, &KEY_CONNECTED, DEVPROP_TYPE_BOOLEAN).map(|b| b != 0);
            let id_s = String::from_utf16_lossy(id);
            if let Some(prev) = out.iter_mut().find(|d| d.name == name) {
                // Un mismo aparato aparece en varios nodos (clásico + LE): nos quedamos con el conectado.
                if connected == Some(true) && prev.connected != Some(true) {
                    *prev = Wireless { id: id_s, kind: guess_kind(&name).into(), name, battery, connected };
                }
                continue;
            }
            out.push(Wireless { id: id_s, kind: guess_kind(&name).into(), name, battery, connected });
        }
        out.sort_by(|a, b| b.connected.cmp(&a.connected).then(a.name.cmp(&b.name)));
        out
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
    pub fn wireless() -> Vec<Wireless> {
        Vec::new()
    }
}

pub use imp::{outputs, set_output, wireless};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tipo_por_nombre() {
        assert_eq!(guess_kind("Logitech MX Master 3S"), "mouse");
        assert_eq!(guess_kind("Teclado Bluetooth"), "keyboard");
        assert_eq!(guess_kind("WH-1000XM4"), "audio");
        assert_eq!(guess_kind("Xbox Wireless Controller"), "gamepad");
        assert_eq!(guess_kind("Cosa rara"), "other");
    }
}
