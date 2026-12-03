//! Modelo de datos del control de medios (independiente de la plataforma).
#![cfg_attr(not(windows), allow(dead_code))]

use serde::Serialize;
use std::time::Instant;

#[derive(Serialize, Clone, PartialEq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub active: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub app: String,
    pub playing: bool,
    pub can_prev: bool,
    pub can_next: bool,
    pub can_seek: bool,
    pub duration_ms: u64,
    pub position_ms: u64,
}

pub enum Event {
    Info(MediaInfo),
    /// `data:` URL de la carátula, o `None` si no hay.
    Thumb(Option<String>),
}

#[derive(Debug, Clone, Copy)]
pub enum Cmd {
    PlayPause,
    Next,
    Prev,
    Seek(u64),
}

pub fn track_key(i: &MediaInfo) -> String {
    format!("{}\u{1}{}\u{1}{}\u{1}{}", i.app, i.title, i.artist, i.album)
}

/// ¿Hay que avisar a la interfaz? Evita IPC si nada relevante cambió; la
/// posición se interpola en el frontend mientras se reproduce.
pub fn needs_emit(prev: &Option<(MediaInfo, Instant)>, now: &MediaInfo) -> bool {
    let Some((p, at)) = prev else { return true };
    let mut a = p.clone();
    let mut b = now.clone();
    a.position_ms = 0;
    b.position_ms = 0;
    if a != b {
        return true;
    }
    let predicted = if p.playing {
        p.position_ms + at.elapsed().as_millis() as u64
    } else {
        p.position_ms
    };
    predicted.abs_diff(now.position_ms) > 1500
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(pos: u64, playing: bool) -> MediaInfo {
        MediaInfo {
            active: true,
            title: "t".into(),
            playing,
            position_ms: pos,
            ..Default::default()
        }
    }

    #[test]
    fn primera_vez_siempre_emite() {
        assert!(needs_emit(&None, &MediaInfo::default()));
    }

    #[test]
    fn sin_cambios_no_emite() {
        let prev = Some((info(10_000, false), Instant::now()));
        assert!(!needs_emit(&prev, &info(10_000, false)));
    }

    #[test]
    fn cambio_de_pista_o_estado_emite() {
        let prev = Some((info(0, true), Instant::now()));
        assert!(needs_emit(&prev, &info(0, false)));
        let mut otra = info(0, true);
        otra.title = "otra".into();
        assert!(needs_emit(&prev, &otra));
    }

    #[test]
    fn salto_de_posicion_emite() {
        let prev = Some((info(10_000, true), Instant::now()));
        assert!(needs_emit(&prev, &info(60_000, true)));
        assert!(!needs_emit(&prev, &info(10_300, true)));
    }

    #[test]
    fn clave_distingue_pistas() {
        let mut a = info(0, true);
        let mut b = a.clone();
        assert_eq!(track_key(&a), track_key(&b));
        b.artist = "x".into();
        assert_ne!(track_key(&a), track_key(&b));
        a.active = false;
    }
}
