//! Lectura de tokens desde el *transcript* (`.jsonl`) de una sesión de Claude Code.
//!
//! Módulo puro (sin Tauri ni Windows). Lee de forma **incremental**: recuerda
//! hasta qué byte llegó y solo procesa lo nuevo, así que el coste es mínimo.
//!
//! Cada mensaje del asistente trae `message.usage`. Claude Code escribe el mismo
//! `message.id` varias veces mientras hace streaming, por eso se descuenta la
//! contribución anterior de un id repetido antes de sumar la nueva.

use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Máximo que se lee del archivo en una sola actualización.
const MAX_CHUNK: u64 = 8 * 1024 * 1024;
/// Ids recientes recordados para detectar mensajes repetidos.
const RECENT: usize = 24;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_creation: u64,
    /// Tokens que ocupa el contexto ahora (último mensaje del asistente).
    pub context: u64,
    pub model: Option<String>,
    pub messages: u32,
}

impl Usage {
    #[cfg(test)]
    pub fn total(&self) -> u64 {
        self.input + self.output + self.cache_read + self.cache_creation
    }
}

#[derive(Default)]
pub struct UsageReader {
    offset: u64,
    /// Fragmento final sin salto de línea (línea a medias).
    partial: Vec<u8>,
    usage: Usage,
    recent: Vec<(String, [u64; 4])>,
}

fn num(v: &serde_json::Value, key: &str) -> u64 {
    v.get(key).and_then(|x| x.as_u64()).unwrap_or(0)
}

impl UsageReader {
    pub fn usage(&self) -> &Usage {
        &self.usage
    }

    /// Procesa una línea del transcript. Devuelve `true` si cambió algo.
    pub fn feed_line(&mut self, line: &str) -> bool {
        // Filtro barato antes de parsear el JSON.
        if !line.contains("\"usage\"") {
            return false;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
            return false;
        };
        if v.get("isSidechain").and_then(|x| x.as_bool()) == Some(true) {
            return false; // mensajes de subagentes: no son el contexto principal
        }
        let Some(msg) = v.get("message") else {
            return false;
        };
        if msg.get("role").and_then(|r| r.as_str()) != Some("assistant") {
            return false;
        }
        let Some(u) = msg.get("usage") else {
            return false;
        };
        let cur = [
            num(u, "input_tokens"),
            num(u, "output_tokens"),
            num(u, "cache_read_input_tokens"),
            num(u, "cache_creation_input_tokens"),
        ];
        if let Some(id) = msg.get("id").and_then(|i| i.as_str()) {
            if let Some(pos) = self.recent.iter().position(|(k, _)| k == id) {
                let prev = self.recent[pos].1;
                self.usage.input = self.usage.input.saturating_sub(prev[0]);
                self.usage.output = self.usage.output.saturating_sub(prev[1]);
                self.usage.cache_read = self.usage.cache_read.saturating_sub(prev[2]);
                self.usage.cache_creation = self.usage.cache_creation.saturating_sub(prev[3]);
                self.usage.messages = self.usage.messages.saturating_sub(1);
                self.recent.remove(pos);
            }
            self.recent.push((id.to_string(), cur));
            if self.recent.len() > RECENT {
                self.recent.remove(0);
            }
        }
        self.usage.input += cur[0];
        self.usage.output += cur[1];
        self.usage.cache_read += cur[2];
        self.usage.cache_creation += cur[3];
        self.usage.messages += 1;
        self.usage.context = cur[0] + cur[2] + cur[3];
        if let Some(m) = msg.get("model").and_then(|m| m.as_str()) {
            if !m.starts_with('<') && self.usage.model.as_deref() != Some(m) {
                self.usage.model = Some(m.to_string());
            }
        }
        true
    }

    /// Alimenta bytes nuevos (pueden traer líneas incompletas). `true` si algo cambió.
    pub fn feed_bytes(&mut self, bytes: &[u8]) -> bool {
        self.partial.extend_from_slice(bytes);
        let mut changed = false;
        while let Some(i) = self.partial.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.partial.drain(..=i).collect();
            if let Ok(s) = std::str::from_utf8(&line) {
                changed |= self.feed_line(s.trim());
            }
        }
        // Defensa: una "línea" gigante sin salto de línea no debe crecer sin límite.
        if self.partial.len() > MAX_CHUNK as usize {
            self.partial.clear();
        }
        changed
    }

    /// Lee lo nuevo del archivo. `true` si los tokens cambiaron.
    pub fn update(&mut self, path: &Path) -> bool {
        if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
            return false;
        }
        let Ok(mut f) = std::fs::File::open(path) else {
            return false;
        };
        let Ok(len) = f.metadata().map(|m| m.len()) else {
            return false;
        };
        if len < self.offset {
            // El archivo se truncó o rotó: empezar de cero.
            *self = UsageReader::default();
        }
        // Primera lectura de un archivo enorme: solo la cola reciente (+ descarta la línea cortada).
        let mut skip_first_line = false;
        if self.offset == 0 && len > MAX_CHUNK {
            self.offset = len - MAX_CHUNK;
            skip_first_line = true;
        }
        if len == self.offset {
            return false;
        }
        if f.seek(SeekFrom::Start(self.offset)).is_err() {
            return false;
        }
        let mut buf = Vec::new();
        if f.take(MAX_CHUNK).read_to_end(&mut buf).is_err() {
            return false;
        }
        self.offset += buf.len() as u64;
        if skip_first_line {
            match buf.iter().position(|b| *b == b'\n') {
                Some(i) => {
                    buf.drain(..=i);
                }
                None => return false,
            }
        }
        self.feed_bytes(&buf)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(id: &str, inp: u64, out: u64, cr: u64, cc: u64) -> String {
        format!(
            r#"{{"type":"assistant","message":{{"id":"{id}","role":"assistant","model":"claude-sonnet-5-5","usage":{{"input_tokens":{inp},"output_tokens":{out},"cache_read_input_tokens":{cr},"cache_creation_input_tokens":{cc}}}}}}}"#
        )
    }

    #[test]
    fn suma_y_contexto() {
        let mut r = UsageReader::default();
        assert!(r.feed_line(&line("a", 10, 5, 100, 0)));
        assert!(r.feed_line(&line("b", 20, 7, 150, 30)));
        let u = r.usage();
        assert_eq!((u.input, u.output, u.cache_read, u.cache_creation), (30, 12, 250, 30));
        assert_eq!(u.context, 20 + 150 + 30);
        assert_eq!(u.total(), 30 + 12 + 250 + 30);
        assert_eq!(u.messages, 2);
        assert_eq!(u.model.as_deref(), Some("claude-sonnet-5-5"));
    }

    #[test]
    fn id_repetido_no_duplica() {
        let mut r = UsageReader::default();
        r.feed_line(&line("a", 10, 1, 0, 0));
        r.feed_line(&line("a", 10, 9, 0, 0)); // el streaming actualiza la salida
        let u = r.usage();
        assert_eq!(u.output, 9);
        assert_eq!(u.input, 10);
        assert_eq!(u.messages, 1);
    }

    #[test]
    fn ignora_ruido() {
        let mut r = UsageReader::default();
        assert!(!r.feed_line("no es json"));
        assert!(!r.feed_line(r#"{"type":"user","message":{"role":"user","content":"hola"}}"#));
        assert!(!r.feed_line(
            r#"{"isSidechain":true,"message":{"role":"assistant","usage":{"input_tokens":5}}}"#
        ));
        assert_eq!(r.usage().total(), 0);
    }

    #[test]
    fn lineas_partidas_entre_lecturas() {
        let mut r = UsageReader::default();
        let l = format!("{}\n", line("a", 1, 2, 3, 4));
        let (a, b) = l.as_bytes().split_at(30);
        assert!(!r.feed_bytes(a));
        assert!(r.feed_bytes(b));
        assert_eq!(r.usage().total(), 10);
    }

    #[test]
    fn lectura_incremental_de_archivo() {
        let dir = std::env::temp_dir().join(format!("blannn-usage-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("t.jsonl");
        std::fs::write(&p, format!("{}\n", line("a", 1, 1, 0, 0))).unwrap();
        let mut r = UsageReader::default();
        assert!(r.update(&p));
        assert!(!r.update(&p), "sin cambios no relee");
        let mut f = std::fs::OpenOptions::new().append(true).open(&p).unwrap();
        use std::io::Write;
        writeln!(f, "{}", line("b", 2, 2, 0, 0)).unwrap();
        assert!(r.update(&p));
        assert_eq!(r.usage().total(), 6);
        assert!(!r.update(&dir.join("x.txt")), "solo .jsonl");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
