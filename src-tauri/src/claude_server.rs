//! Servidor HTTP local (solo 127.0.0.1) que recibe los *hooks* de Claude Code.
//!
//! Seguridad:
//! - Escucha únicamente en loopback.
//! - Exige la cabecera `X-Blannn-Token` (un navegador no puede enviarla en una
//!   petición cross-origin sin preflight, que no respondemos).
//! - Cuerpo limitado a 256 KB.

use crate::claude_state::{HookEvent, Session, Tracker};
use crate::usage::UsageReader;
use std::collections::HashMap;
use std::io::Read;
use std::time::Instant;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tiny_http::{Method, Response, Server};

pub const HOOK_PATH: &str = "/blannn";
const MAX_BODY: u64 = 256 * 1024;
const WORKERS: usize = 3;

pub type OnChange = Arc<dyn Fn(Vec<Session>) + Send + Sync>;
type Readers = Arc<Mutex<HashMap<String, (UsageReader, Instant)>>>;

pub struct ClaudeServer {
    pub port: u16,
    tracker: Arc<Mutex<Tracker>>,
}

impl ClaudeServer {
    pub fn snapshot(&self) -> Vec<Session> {
        self.tracker
            .lock()
            .map(|t| t.snapshot())
            .unwrap_or_default()
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Arranca el servidor. `port = 0` elige un puerto libre (útil en pruebas).
pub fn start(port: u16, token: String, on_change: OnChange) -> Result<ClaudeServer, String> {
    let server = Server::http(("127.0.0.1", port))
        .map_err(|e| format!("no se pudo abrir 127.0.0.1:{port}: {e}"))?;
    let real_port = server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .unwrap_or(port);
    let server = Arc::new(server);
    let tracker = Arc::new(Mutex::new(Tracker::new()));
    let readers: Readers = Arc::new(Mutex::new(HashMap::new()));

    for i in 0..WORKERS {
        let server = server.clone();
        let tracker = tracker.clone();
        let token = token.clone();
        let on_change = on_change.clone();
        let readers = readers.clone();
        std::thread::Builder::new()
            .name(format!("blannn-claude-http-{i}"))
            .spawn(move || {
                while let Ok(request) = server.recv() {
                    handle(request, &token, &tracker, &readers, &on_change);
                }
            })
            .map_err(|e| e.to_string())?;
    }

    {
        let tracker = tracker.clone();
        let on_change = on_change.clone();
        std::thread::Builder::new()
            .name("blannn-claude-prune".into())
            .spawn(move || loop {
                std::thread::sleep(Duration::from_secs(15));
                let snap = {
                    let mut t = match tracker.lock() {
                        Ok(t) => t,
                        Err(_) => return,
                    };
                    if t.prune(now_ms()) {
                        Some(t.snapshot())
                    } else {
                        None
                    }
                };
                if let Some(s) = snap {
                    on_change(s);
                }
            })
            .map_err(|e| e.to_string())?;
    }

    Ok(ClaudeServer {
        port: real_port,
        tracker,
    })
}

fn handle(
    mut request: tiny_http::Request,
    token: &str,
    tracker: &Arc<Mutex<Tracker>>,
    readers: &Readers,
    on_change: &OnChange,
) {
    let path_ok = request.url().split('?').next() == Some(HOOK_PATH);
    if !path_ok {
        let _ = request.respond(Response::empty(404));
        return;
    }
    if *request.method() != Method::Post {
        let _ = request.respond(Response::empty(405));
        return;
    }
    let authorized = request
        .headers()
        .iter()
        .any(|h| h.field.equiv("X-Blannn-Token") && h.value.as_str() == token);
    if !authorized {
        let _ = request.respond(Response::empty(401));
        return;
    }
    if request
        .body_length()
        .map(|l| l as u64 > MAX_BODY)
        .unwrap_or(false)
    {
        let _ = request.respond(Response::empty(413));
        return;
    }
    let mut body = Vec::new();
    if request
        .as_reader()
        .take(MAX_BODY)
        .read_to_end(&mut body)
        .is_err()
    {
        let _ = request.respond(Response::empty(400));
        return;
    }
    let event: HookEvent = match serde_json::from_slice(&body) {
        Ok(e) => e,
        Err(_) => {
            let _ = request.respond(Response::empty(400));
            return;
        }
    };

    let snap = {
        let mut t = match tracker.lock() {
            Ok(t) => t,
            Err(_) => {
                let _ = request.respond(Response::empty(500));
                return;
            }
        };
        if t.apply(&event, now_ms()) {
            Some(t.snapshot())
        } else {
            None
        }
    };
    // Responder primero: Claude Code espera la respuesta del hook.
    let _ = request.respond(Response::empty(200));
    if let Some(s) = snap {
        on_change(s);
    }
    refresh_usage(&event, tracker, readers, on_change);
}

/// Actualiza los tokens de la sesión leyendo lo nuevo del transcript (como mucho 1 vez/s por sesión).
fn refresh_usage(
    event: &HookEvent,
    tracker: &Arc<Mutex<Tracker>>,
    readers: &Readers,
    on_change: &OnChange,
) {
    let Some(path) = event.transcript_path.as_deref() else {
        return;
    };
    if event.hook_event_name == "SessionEnd" {
        if let Ok(mut r) = readers.lock() {
            r.remove(&event.session_id);
        }
        return;
    }
    let force = matches!(event.hook_event_name.as_str(), "Stop" | "SessionStart");
    let usage = {
        let Ok(mut map) = readers.lock() else {
            return;
        };
        if map.len() >= 64 && !map.contains_key(&event.session_id) {
            return;
        }
        let entry = map
            .entry(event.session_id.clone())
            .or_insert_with(|| (UsageReader::default(), Instant::now() - Duration::from_secs(5)));
        if !force && entry.1.elapsed() < Duration::from_secs(1) {
            return;
        }
        entry.1 = Instant::now();
        if !entry.0.update(std::path::Path::new(path)) {
            return;
        }
        entry.0.usage().clone()
    };
    let snap = {
        let Ok(mut t) = tracker.lock() else {
            return;
        };
        if t.set_usage(&event.session_id, usage) {
            Some(t.snapshot())
        } else {
            None
        }
    };
    if let Some(s) = snap {
        on_change(s);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::sync::mpsc;

    fn post(port: u16, path: &str, token: Option<&str>, body: &str) -> u16 {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut req = format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
            body.len()
        );
        if let Some(t) = token {
            req.push_str(&format!("X-Blannn-Token: {t}\r\n"));
        }
        req.push_str("\r\n");
        req.push_str(body);
        s.write_all(req.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out.split_whitespace().nth(1).unwrap().parse().unwrap()
    }

    #[test]
    fn http_de_extremo_a_extremo() {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let srv = start(
            0,
            "secreto".into(),
            Arc::new(move |s| {
                let _ = tx.lock().unwrap().send(s);
            }),
        )
        .unwrap();
        let body = r#"{"session_id":"abc","hook_event_name":"UserPromptSubmit","cwd":"/x/proy"}"#;

        assert_eq!(post(srv.port, "/blannn", None, body), 401);
        assert_eq!(post(srv.port, "/blannn", Some("mal"), body), 401);
        assert_eq!(post(srv.port, "/otra", Some("secreto"), body), 404);
        assert_eq!(post(srv.port, "/blannn", Some("secreto"), "no-json"), 400);
        assert!(rx.try_recv().is_err(), "nada válido todavía");

        assert_eq!(post(srv.port, "/blannn", Some("secreto"), body), 200);
        let snap = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(snap.len(), 1);
        assert_eq!(snap[0].project, "proy");
        assert_eq!(srv.snapshot().len(), 1);
    }
}
