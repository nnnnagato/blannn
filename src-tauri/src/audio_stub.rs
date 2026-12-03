//! Sustituto para sistemas que no son Windows (solo para `cargo check`).

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct VolumeState {
    pub level: f32,
    pub muted: bool,
}

const NO: &str = "el control de volumen solo existe en Windows";

pub fn get() -> Result<VolumeState, String> {
    Err(NO.into())
}
pub fn set_level(_level: f32) -> Result<VolumeState, String> {
    Err(NO.into())
}
pub fn set_mute(_muted: bool) -> Result<VolumeState, String> {
    Err(NO.into())
}

pub struct PeakMeter;

impl PeakMeter {
    pub fn open() -> Result<Self, String> {
        Err(NO.into())
    }
    pub fn peak(&self) -> f32 {
        0.0
    }
}
