//! Instala / quita los hooks de blannn en `~/.claude/settings.json`.
//!
//! Se usan hooks de tipo `http`: no requieren shell, `curl` ni scripts, así que
//! funcionan igual en Windows 10, 11 y LTSC. Solo se tocan las entradas propias
//! (las que apuntan a `http://127.0.0.1:<puerto>/blannn`); el resto del archivo
//! se conserva y se crea una copia de seguridad antes de escribir.

use crate::claude_server::HOOK_PATH;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

pub const EVENTS: [&str; 8] = [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PermissionRequest",
    "Notification",
    "Stop",
    "SessionEnd",
];

pub fn settings_path() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".claude").join("settings.json"))
}

fn is_ours(group: &Value) -> bool {
    group
        .get("hooks")
        .and_then(Value::as_array)
        .map(|hs| {
            hs.iter().any(|h| {
                h.get("type").and_then(Value::as_str) == Some("http")
                    && h.get("url")
                        .and_then(Value::as_str)
                        .map(|u| u.starts_with("http://127.0.0.1:") && u.ends_with(HOOK_PATH))
                        .unwrap_or(false)
            })
        })
        .unwrap_or(false)
}

fn read_root(path: &Path) -> Result<Value, String> {
    match std::fs::read_to_string(path) {
        Ok(text) if text.trim().is_empty() => Ok(Value::Object(Map::new())),
        Ok(text) => {
            let v: Value = serde_json::from_str(&text)
                .map_err(|e| format!("settings.json no es JSON válido ({e}); no se modificó"))?;
            if v.is_object() {
                Ok(v)
            } else {
                Err("settings.json no es un objeto JSON; no se modificó".into())
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Object(Map::new())),
        Err(e) => Err(format!("no se pudo leer settings.json: {e}")),
    }
}

fn write_root(path: &Path, root: &Value) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if path.exists() {
        let bak = path.with_file_name("settings.json.blannn.bak");
        std::fs::copy(path, &bak).map_err(|e| format!("no se pudo crear la copia: {e}"))?;
    }
    let mut text = serde_json::to_string_pretty(root).map_err(|e| e.to_string())?;
    text.push('\n');
    let tmp = path.with_file_name("settings.json.blannn.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Aplica la instalación sobre un JSON ya cargado (separado para poder probarlo).
pub fn apply_install(root: &mut Value, port: u16, token: &str) {
    let obj = root.as_object_mut().expect("root es objeto");
    let hooks = obj
        .entry("hooks")
        .or_insert_with(|| Value::Object(Map::new()));
    if !hooks.is_object() {
        *hooks = Value::Object(Map::new());
    }
    let hooks = hooks.as_object_mut().expect("hooks es objeto");
    for event in EVENTS {
        let arr = hooks
            .entry(event)
            .or_insert_with(|| Value::Array(Vec::new()));
        if !arr.is_array() {
            *arr = Value::Array(Vec::new());
        }
        let arr = arr.as_array_mut().expect("array");
        arr.retain(|g| !is_ours(g));
        arr.push(json!({
            "hooks": [{
                "type": "http",
                "url": format!("http://127.0.0.1:{port}{HOOK_PATH}"),
                "timeout": 5,
                "headers": { "X-Blannn-Token": token }
            }]
        }));
    }
}

/// Quita nuestras entradas. Devuelve cuántas se eliminaron.
pub fn apply_uninstall(root: &mut Value) -> usize {
    let mut removed = 0;
    if let Some(hooks) = root.get_mut("hooks").and_then(Value::as_object_mut) {
        for (_, arr) in hooks.iter_mut() {
            if let Some(a) = arr.as_array_mut() {
                let before = a.len();
                a.retain(|g| !is_ours(g));
                removed += before - a.len();
            }
        }
        hooks.retain(|_, v| v.as_array().map(|a| !a.is_empty()).unwrap_or(true));
    }
    let empty = root
        .get("hooks")
        .and_then(Value::as_object)
        .map(|h| h.is_empty())
        .unwrap_or(false);
    if empty {
        if let Some(o) = root.as_object_mut() {
            o.remove("hooks");
        }
    }
    removed
}

pub fn is_installed(root: &Value) -> bool {
    EVENTS.iter().all(|e| {
        root.get("hooks")
            .and_then(|h| h.get(*e))
            .and_then(Value::as_array)
            .map(|a| a.iter().any(is_ours))
            .unwrap_or(false)
    })
}

pub fn install(port: u16, token: &str) -> Result<String, String> {
    let path = settings_path().ok_or("no se encontró la carpeta de usuario")?;
    let mut root = read_root(&path)?;
    apply_install(&mut root, port, token);
    write_root(&path, &root)?;
    Ok(path.display().to_string())
}

pub fn uninstall() -> Result<usize, String> {
    let path = settings_path().ok_or("no se encontró la carpeta de usuario")?;
    if !path.exists() {
        return Ok(0);
    }
    let mut root = read_root(&path)?;
    let n = apply_uninstall(&mut root);
    if n > 0 {
        write_root(&path, &root)?;
    }
    Ok(n)
}

pub fn status() -> bool {
    settings_path()
        .and_then(|p| read_root(&p).ok())
        .map(|r| is_installed(&r))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instala_conserva_y_desinstala() {
        let mut root = json!({
            "theme": "dark",
            "hooks": {
                "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "echo hola"}]}]
            }
        });
        apply_install(&mut root, 47821, "tok");
        assert!(is_installed(&root));
        assert_eq!(root["theme"], "dark");
        // la entrada ajena sigue ahí, y la nuestra se añadió después
        let pre = root["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(pre.len(), 2);
        assert_eq!(pre[0]["hooks"][0]["command"], "echo hola");

        // idempotente
        apply_install(&mut root, 47821, "tok2");
        assert_eq!(root["hooks"]["PreToolUse"].as_array().unwrap().len(), 2);
        assert_eq!(
            root["hooks"]["Stop"][0]["hooks"][0]["headers"]["X-Blannn-Token"],
            "tok2"
        );

        let n = apply_uninstall(&mut root);
        assert_eq!(n, EVENTS.len());
        assert!(!is_installed(&root));
        assert_eq!(root["hooks"]["PreToolUse"].as_array().unwrap().len(), 1);
        assert!(root["hooks"].get("Stop").is_none());
    }

    #[test]
    fn desinstalar_limpia_hooks_vacio() {
        let mut root = json!({});
        apply_install(&mut root, 1234, "t");
        apply_uninstall(&mut root);
        assert!(root.get("hooks").is_none());
    }

    #[test]
    fn no_toca_hooks_http_ajenos() {
        let mut root = json!({"hooks": {"Stop": [{"hooks": [{"type":"http","url":"https://ejemplo.com/hook"}]}]}});
        apply_install(&mut root, 1234, "t");
        assert_eq!(root["hooks"]["Stop"].as_array().unwrap().len(), 2);
        apply_uninstall(&mut root);
        assert_eq!(root["hooks"]["Stop"].as_array().unwrap().len(), 1);
    }
}
