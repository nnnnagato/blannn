//! Estado de las sesiones de Claude Code, alimentado por los *hooks* HTTP.
//!
//! Módulo puro (sin Tauri ni Windows): se puede probar en cualquier sistema.

use serde::{Deserialize, Serialize};
use crate::usage::Usage;
use std::collections::HashMap;

/// Si una sesión está "Working" y no llega ningún evento durante este tiempo,
/// se considera inactiva (p. ej. el usuario pulsó Esc, que no dispara `Stop`).
pub const WORKING_TIMEOUT_MS: u64 = 180_000;
/// Las sesiones sin actividad durante este tiempo se descartan.
pub const SESSION_TTL_MS: u64 = 6 * 60 * 60 * 1000;
/// Máximo de sesiones guardadas (defensa ante spam local).
const MAX_SESSIONS: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Idle,
    Working,
    Attention,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Session {
    pub id: String,
    pub project: String,
    pub cwd: String,
    pub status: Status,
    pub tool: Option<String>,
    pub detail: Option<String>,
    pub message: Option<String>,
    /// Marca de tiempo (ms epoch) en que empezó el estado actual.
    pub since_ms: u64,
    /// Última vez (ms epoch) que llegó un evento de esta sesión.
    pub updated_ms: u64,
    /// Ruta del transcript (no sale hacia la interfaz).
    #[serde(skip)]
    pub transcript: Option<String>,
    /// Tokens consumidos en esta sesión.
    pub usage: Usage,
}

/// Cuerpo JSON que Claude Code envía al hook (solo los campos que usamos).
#[derive(Debug, Deserialize)]
pub struct HookEvent {
    pub session_id: String,
    pub hook_event_name: String,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub tool_name: Option<String>,
    #[serde(default)]
    pub tool_input: Option<serde_json::Value>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub notification_type: Option<String>,
    #[serde(default)]
    pub transcript_path: Option<String>,
}

#[derive(Default)]
pub struct Tracker {
    sessions: HashMap<String, Session>,
}

fn truncate(s: &str, max: usize) -> String {
    let s = s.trim();
    let mut out: String = s.chars().take(max).collect();
    if s.chars().count() > max {
        out.push('…');
    }
    out
}

fn basename(path: &str) -> String {
    path.trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .to_string()
}

/// Resumen corto de lo que está haciendo una herramienta.
fn tool_detail(tool: &str, input: Option<&serde_json::Value>) -> Option<String> {
    let input = input?;
    let get = |k: &str| input.get(k).and_then(|v| v.as_str());
    let raw = match tool {
        "Bash" => get("command").map(|c| c.lines().next().unwrap_or("").to_string()),
        "Edit" | "MultiEdit" | "Write" | "Read" | "NotebookEdit" => get("file_path")
            .or_else(|| get("notebook_path"))
            .map(basename),
        "Grep" | "Glob" => get("pattern").map(str::to_string),
        "WebFetch" => get("url").map(str::to_string),
        "WebSearch" => get("query").map(str::to_string),
        "Task" | "Agent" => get("description").map(str::to_string),
        _ => None,
    }?;
    if raw.trim().is_empty() {
        None
    } else {
        Some(truncate(&raw, 70))
    }
}

impl Tracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// Aplica un evento. Devuelve `true` si algo visible cambió.
    pub fn apply(&mut self, ev: &HookEvent, now: u64) -> bool {
        if ev.session_id.is_empty() || ev.session_id.len() > 128 {
            return false;
        }
        if ev.hook_event_name == "SessionEnd" {
            return self.sessions.remove(&ev.session_id).is_some();
        }
        // Eventos de subagentes y similares no cambian el estado principal.
        if matches!(
            ev.hook_event_name.as_str(),
            "SubagentStop" | "SubagentStart"
        ) {
            return false;
        }

        if !self.sessions.contains_key(&ev.session_id) {
            if self.sessions.len() >= MAX_SESSIONS {
                return false;
            }
            let cwd = ev.cwd.clone().unwrap_or_default();
            let project = match basename(&cwd) {
                p if p.is_empty() => "Claude".to_string(),
                p => truncate(&p, 40),
            };
            self.sessions.insert(
                ev.session_id.clone(),
                Session {
                    id: ev.session_id.clone(),
                    project,
                    cwd,
                    status: Status::Idle,
                    tool: None,
                    detail: None,
                    message: None,
                    since_ms: now,
                    updated_ms: now,
                    transcript: None,
                    usage: Usage::default(),
                },
            );
        }
        let s = self
            .sessions
            .get_mut(&ev.session_id)
            .expect("insertada arriba");
        let before = s.clone();
        s.updated_ms = now;
        if let Some(t) = ev.transcript_path.as_deref() {
            if t.len() < 1024 && s.transcript.as_deref() != Some(t) {
                s.transcript = Some(t.to_string());
            }
        }

        let set_status = |s: &mut Session, st: Status| {
            if s.status != st {
                s.status = st;
                s.since_ms = now;
            }
        };

        match ev.hook_event_name.as_str() {
            "SessionStart" | "Stop" => {
                set_status(s, Status::Idle);
                s.tool = None;
                s.detail = None;
                s.message = None;
            }
            "UserPromptSubmit" => {
                set_status(s, Status::Working);
                s.tool = None;
                s.detail = None;
                s.message = None;
            }
            "PreToolUse" => {
                set_status(s, Status::Working);
                s.tool = ev.tool_name.clone();
                s.detail = ev
                    .tool_name
                    .as_deref()
                    .and_then(|t| tool_detail(t, ev.tool_input.as_ref()));
                s.message = None;
            }
            "PostToolUse" | "PostToolUseFailure" => {
                // Tras permitir/denegar un permiso, vuelve a "trabajando".
                set_status(s, Status::Working);
                s.message = None;
            }
            "PermissionRequest" => {
                set_status(s, Status::Attention);
                s.message = ev.message.as_deref().map(|m| truncate(m, 120));
            }
            "Notification" => match ev.notification_type.as_deref() {
                Some("idle_prompt") => {
                    set_status(s, Status::Idle);
                    s.tool = None;
                    s.detail = None;
                    s.message = ev.message.as_deref().map(|m| truncate(m, 120));
                }
                Some("auth_success") => {}
                _ => {
                    set_status(s, Status::Attention);
                    s.message = ev.message.as_deref().map(|m| truncate(m, 120));
                }
            },
            _ => {}
        }
        // `updated_ms` cambia siempre; para decidir si notificar, lo ignoramos.
        let mut a = before;
        let mut b = s.clone();
        a.updated_ms = 0;
        b.updated_ms = 0;
        a != b
    }

    /// Guarda los tokens de una sesión. `true` si cambiaron.
    pub fn set_usage(&mut self, id: &str, usage: Usage) -> bool {
        match self.sessions.get_mut(id) {
            Some(s) if s.usage != usage => {
                s.usage = usage;
                true
            }
            _ => false,
        }
    }

    /// Degrada sesiones "Working" sin señales y elimina las muy antiguas.
    pub fn prune(&mut self, now: u64) -> bool {
        let mut changed = false;
        for s in self.sessions.values_mut() {
            if s.status == Status::Working && now.saturating_sub(s.updated_ms) > WORKING_TIMEOUT_MS
            {
                s.status = Status::Idle;
                s.tool = None;
                s.detail = None;
                s.since_ms = now;
                changed = true;
            }
        }
        let before = self.sessions.len();
        self.sessions
            .retain(|_, s| now.saturating_sub(s.updated_ms) <= SESSION_TTL_MS);
        changed || self.sessions.len() != before
    }

    /// Sesiones ordenadas: atención, trabajando, inactivas; luego más recientes.
    pub fn snapshot(&self) -> Vec<Session> {
        let rank = |s: &Session| match s.status {
            Status::Attention => 0,
            Status::Working => 1,
            Status::Idle => 2,
        };
        let mut v: Vec<Session> = self.sessions.values().cloned().collect();
        v.sort_by(|a, b| {
            rank(a)
                .cmp(&rank(b))
                .then(b.updated_ms.cmp(&a.updated_ms))
                .then(a.id.cmp(&b.id))
        });
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ev(name: &str) -> HookEvent {
        HookEvent {
            session_id: "s1".into(),
            hook_event_name: name.into(),
            cwd: Some("C:\\proyectos\\blannn".into()),
            tool_name: None,
            tool_input: None,
            message: None,
            notification_type: None,
            transcript_path: None,
        }
    }

    #[test]
    fn flujo_basico() {
        let mut t = Tracker::new();
        assert!(t.apply(&ev("UserPromptSubmit"), 1000));
        let s = &t.snapshot()[0];
        assert_eq!(s.project, "blannn");
        assert_eq!(s.status, Status::Working);

        let mut pre = ev("PreToolUse");
        pre.tool_name = Some("Bash".into());
        pre.tool_input = Some(json!({"command": "npm test\nsegunda línea"}));
        assert!(t.apply(&pre, 2000));
        let s = &t.snapshot()[0];
        assert_eq!(s.tool.as_deref(), Some("Bash"));
        assert_eq!(s.detail.as_deref(), Some("npm test"));
        assert_eq!(s.since_ms, 1000, "since no cambia mientras siga trabajando");

        assert!(t.apply(&ev("Stop"), 3000));
        assert_eq!(t.snapshot()[0].status, Status::Idle);
        assert!(t.apply(&ev("SessionEnd"), 4000));
        assert!(t.snapshot().is_empty());
    }

    #[test]
    fn atencion_y_vuelta() {
        let mut t = Tracker::new();
        t.apply(&ev("UserPromptSubmit"), 10);
        let mut n = ev("Notification");
        n.notification_type = Some("permission_prompt".into());
        n.message = Some("Claude needs your permission".into());
        assert!(t.apply(&n, 20));
        assert_eq!(t.snapshot()[0].status, Status::Attention);
        assert!(t.apply(&ev("PostToolUse"), 30));
        assert_eq!(t.snapshot()[0].status, Status::Working);
    }

    #[test]
    fn idle_prompt_no_es_atencion() {
        let mut t = Tracker::new();
        t.apply(&ev("UserPromptSubmit"), 10);
        let mut n = ev("Notification");
        n.notification_type = Some("idle_prompt".into());
        t.apply(&n, 20);
        assert_eq!(t.snapshot()[0].status, Status::Idle);
    }

    #[test]
    fn evento_repetido_no_notifica() {
        let mut t = Tracker::new();
        assert!(t.apply(&ev("UserPromptSubmit"), 10));
        assert!(!t.apply(&ev("UserPromptSubmit"), 20));
    }

    #[test]
    fn prune_degrada_y_borra() {
        let mut t = Tracker::new();
        t.apply(&ev("UserPromptSubmit"), 0);
        assert!(!t.prune(WORKING_TIMEOUT_MS));
        assert!(t.prune(WORKING_TIMEOUT_MS + 1));
        assert_eq!(t.snapshot()[0].status, Status::Idle);
        assert!(t.prune(SESSION_TTL_MS + 10));
        assert!(t.snapshot().is_empty());
    }

    #[test]
    fn truncado_respeta_utf8() {
        let largo = "ñ".repeat(200);
        let r = truncate(&largo, 70);
        assert_eq!(r.chars().count(), 71);
    }

    #[test]
    fn rechaza_ids_invalidos() {
        let mut t = Tracker::new();
        let mut e = ev("UserPromptSubmit");
        e.session_id = String::new();
        assert!(!t.apply(&e, 1));
        e.session_id = "x".repeat(500);
        assert!(!t.apply(&e, 1));
    }

    #[test]
    fn basename_windows_y_unix() {
        assert_eq!(basename("C:\\a\\b\\proyecto\\"), "proyecto");
        assert_eq!(basename("/home/u/app"), "app");
    }
}
