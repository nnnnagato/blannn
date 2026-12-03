//! Volumen maestro del dispositivo de salida predeterminado (WASAPI / MMDevice).

use serde::Serialize;
use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioMeterInformation};
use windows::Win32::Media::Audio::{eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct VolumeState {
    /// 0.0 – 1.0
    pub level: f32,
    pub muted: bool,
}

fn endpoint() -> windows::core::Result<IAudioEndpointVolume> {
    unsafe {
        // Puede devolver S_FALSE / RPC_E_CHANGED_MODE si el hilo ya estaba
        // inicializado; en ambos casos COM sigue siendo utilizable.
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
    }
}

fn err(e: windows::core::Error) -> String {
    format!("audio: {e}")
}

pub fn get() -> Result<VolumeState, String> {
    let ep = endpoint().map_err(err)?;
    unsafe {
        let level = ep.GetMasterVolumeLevelScalar().map_err(err)?;
        let muted = ep.GetMute().map_err(err)?.as_bool();
        Ok(VolumeState { level, muted })
    }
}

pub fn set_level(level: f32) -> Result<VolumeState, String> {
    let level = if level.is_finite() {
        level.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let ep = endpoint().map_err(err)?;
    unsafe {
        ep.SetMasterVolumeLevelScalar(level, std::ptr::null())
            .map_err(err)?;
        // Subir el volumen desde silencio debe quitar el mute.
        if level > 0.0 && ep.GetMute().map_err(err)?.as_bool() {
            ep.SetMute(false, std::ptr::null()).map_err(err)?;
        }
        Ok(VolumeState {
            level: ep.GetMasterVolumeLevelScalar().map_err(err)?,
            muted: ep.GetMute().map_err(err)?.as_bool(),
        })
    }
}

pub fn set_mute(muted: bool) -> Result<VolumeState, String> {
    let ep = endpoint().map_err(err)?;
    unsafe {
        ep.SetMute(muted, std::ptr::null()).map_err(err)?;
        Ok(VolumeState {
            level: ep.GetMasterVolumeLevelScalar().map_err(err)?,
            muted: ep.GetMute().map_err(err)?.as_bool(),
        })
    }
}

/// Medidor de pico de lo que suena por el dispositivo de salida (para animar las barras de la isla).
pub struct PeakMeter {
    meter: IAudioMeterInformation,
}

impl PeakMeter {
    /// Debe llamarse en el hilo que lo vaya a usar (COM).
    pub fn open() -> Result<Self, String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(err)?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(err)?;
            let meter = device
                .Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)
                .map_err(err)?;
            Ok(Self { meter })
        }
    }

    /// Pico actual, 0.0 – 1.0.
    pub fn peak(&self) -> f32 {
        unsafe { self.meter.GetPeakValue().unwrap_or(0.0).clamp(0.0, 1.0) }
    }
}
