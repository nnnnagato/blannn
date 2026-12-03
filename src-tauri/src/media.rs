//! Control de medios del sistema (SMTC: Spotify, YouTube en el navegador,
//! reproductores locales…). Todo en un único hilo propietario de COM/WinRT.

use crate::media_model::{needs_emit, track_key, Cmd, Event, MediaInfo};
use base64::Engine;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus,
};
use windows::Storage::Streams::DataReader;
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

const POLL: Duration = Duration::from_millis(1000);
const AFTER_CMD: Duration = Duration::from_millis(180);
const MAX_THUMB_BYTES: u64 = 1_500_000;
const TICKS_PER_MS: i64 = 10_000;

fn read_info(session: &Session) -> windows::core::Result<MediaInfo> {
    let props = session.TryGetMediaPropertiesAsync()?.join()?;
    let pb = session.GetPlaybackInfo()?;
    let controls = pb.Controls()?;
    let tl = session.GetTimelineProperties()?;
    let start = tl.StartTime()?.Duration;
    let end = tl.EndTime()?.Duration;
    let pos = tl.Position()?.Duration;
    Ok(MediaInfo {
        active: true,
        title: props.Title()?.to_string(),
        artist: props.Artist()?.to_string(),
        album: props.AlbumTitle()?.to_string(),
        app: session.SourceAppUserModelId()?.to_string(),
        playing: pb.PlaybackStatus()? == PlaybackStatus::Playing,
        can_prev: controls.IsPreviousEnabled()?,
        can_next: controls.IsNextEnabled()?,
        can_seek: controls.IsPlaybackPositionEnabled()?,
        duration_ms: ((end - start).max(0) / TICKS_PER_MS) as u64,
        position_ms: ((pos - start).max(0) / TICKS_PER_MS) as u64,
    })
}

fn read_thumb(session: &Session) -> Option<String> {
    let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
    let reference = props.Thumbnail().ok()?;
    let stream = reference.OpenReadAsync().ok()?.join().ok()?;
    let size = stream.Size().ok()?;
    if size == 0 || size > MAX_THUMB_BYTES {
        return None;
    }
    let mime = stream.ContentType().ok()?.to_string();
    let mime = if mime.starts_with("image/") {
        mime
    } else {
        "image/jpeg".into()
    };
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    reader.LoadAsync(size as u32).ok()?.join().ok()?;
    let mut buf = vec![0u8; size as usize];
    reader.ReadBytes(&mut buf).ok()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(buf);
    Some(format!("data:{mime};base64,{b64}"))
}

fn run_cmd(session: &Session, cmd: Cmd) {
    let _ = match cmd {
        Cmd::PlayPause => session.TryTogglePlayPauseAsync().and_then(|o| o.join()),
        Cmd::Next => session.TrySkipNextAsync().and_then(|o| o.join()),
        Cmd::Prev => session.TrySkipPreviousAsync().and_then(|o| o.join()),
        Cmd::Seek(ms) => session
            .TryChangePlaybackPositionAsync((ms as i64).saturating_mul(TICKS_PER_MS))
            .and_then(|o| o.join()),
    };
}

/// Bucle principal: bloquea el hilo actual. Termina cuando se cierra `rx`.
pub fn run(rx: Receiver<Cmd>, emit: impl Fn(Event)) {
    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
    }
    let mut manager: Option<Manager> = None;
    let mut last: Option<(MediaInfo, Instant)> = None;
    let mut last_key = String::new();
    let mut wait = POLL;

    loop {
        if manager.is_none() {
            manager = Manager::RequestAsync().and_then(|o| o.join()).ok();
        }
        let session = manager.as_ref().and_then(|m| m.GetCurrentSession().ok());
        let info = session
            .as_ref()
            .and_then(|s| read_info(s).ok())
            .unwrap_or_default();

        if needs_emit(&last, &info) {
            let key = if info.active {
                track_key(&info)
            } else {
                String::new()
            };
            let changed_track = key != last_key;
            emit(Event::Info(info.clone()));
            if changed_track {
                let thumb = session.as_ref().and_then(read_thumb);
                emit(Event::Thumb(thumb));
                last_key = key;
            }
            last = Some((info, Instant::now()));
        }

        match rx.recv_timeout(wait) {
            Ok(cmd) => {
                if let Some(s) = &session {
                    run_cmd(s, cmd);
                }
                wait = AFTER_CMD;
            }
            Err(RecvTimeoutError::Timeout) => wait = POLL,
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}
