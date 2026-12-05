//! Configuración persistente (`%APPDATA%\blannn\config.json`).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const DEFAULT_ACCENT: &str = "#e8c5e5";

/// App fijada en la barra de tareas.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct PinnedApp {
    pub name: String,
    pub path: String,
    pub args: String,
}

/// Posición de la isla en un monitor.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Placement {
    pub edge: String,
    pub align: String,
    pub offset_x: i32,
    pub side_pos: f64,
}

impl Default for Placement {
    fn default() -> Self {
        Self { edge: "top".into(), align: "center".into(), offset_x: 0, side_pos: 0.3 }
    }
}

impl Placement {
    fn sanitize(&mut self) {
        if !matches!(self.edge.as_str(), "top" | "left" | "right") {
            self.edge = "top".into();
        }
        if !matches!(self.align.as_str(), "center" | "left" | "right") {
            self.align = "center".into();
        }
        self.offset_x = self.offset_x.clamp(-4000, 4000);
        self.side_pos = if self.side_pos.is_finite() { self.side_pos.clamp(0.0, 1.0) } else { 0.3 };
    }
}

/// Isla dinámica.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct IslandCfg {
    /// Todos los monitores comparten la posición global (edge/align/offset_x/side_pos).
    pub sync_monitors: bool,
    /// Posición propia de cada monitor (clave: nombre del monitor); si falta, vale la global.
    pub per_monitor: std::collections::BTreeMap<String, Placement>,
    pub enabled: bool,
    /// Nombres de monitor donde aparece; vacío = todos.
    pub monitors: Vec<String>,
    /// "center" | "left" | "right".
    pub align: String,
    /// Desplazamiento horizontal en px lógicos (útil para no tapar el botón "+" del navegador).
    pub offset_x: i32,
    /// Tiempo con el cursor encima antes de expandir (ms).
    pub expand_delay_ms: u32,
    /// En reposo los clics atraviesan la isla (solo se captura al expandir).
    pub click_through: bool,
    /// Modo "notch": pegada al borde superior con orejas. Desactivado = píldora flotante.
    pub notch: bool,
    /// Ocultado inteligente: se esconde en el borde si una ventana toca su zona; reaparece al acercar el ratón.
    pub auto_hide: bool,
    /// Borde donde vive: "top" | "left" | "right".
    pub edge: String,
    /// Posición vertical (0–1 de la altura del monitor) cuando va en un costado.
    pub side_pos: f64,
}

impl Default for IslandCfg {
    fn default() -> Self {
        Self {
            sync_monitors: false,
            per_monitor: Default::default(),
            enabled: true,
            monitors: Vec::new(),
            align: "center".into(),
            offset_x: 0,
            expand_delay_ms: 450,
            click_through: true,
            notch: true,
            auto_hide: false,
            edge: "top".into(),
            side_pos: 0.3,
        }
    }
}

/// Barra de tareas inferior (dock).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct DockCfg {
    pub enabled: bool,
    pub monitors: Vec<String>,
    /// Ampliar el icono bajo el cursor.
    pub magnify: bool,
    /// Mostrar también las apps abiertas que no están fijadas.
    pub show_running: bool,
    /// Reemplaza la barra de tareas de Windows (en todos los monitores).
    pub replace_taskbar: bool,
    /// Reserva su franja en el área de trabajo (las ventanas maximizadas no quedan debajo del dock).
    pub reserve: bool,
    /// Ocultado inteligente (ver `IslandCfg::auto_hide`).
    pub auto_hide: bool,
    pub pinned: Vec<PinnedApp>,
}

impl Default for DockCfg {
    fn default() -> Self {
        Self {
            enabled: true,
            monitors: Vec::new(),
            magnify: true,
            show_running: true,
            replace_taskbar: true,
            reserve: false,
            auto_hide: true,
            pinned: Vec::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Config {
    /// Espejo informativo; la fuente de verdad es el registro de Windows.
    pub autostart: bool,
    /// Expandir la isla al pasar el cursor.
    pub hover_expand: bool,
    /// Rueda del ratón sobre la isla compacta = volumen.
    pub wheel_volume: bool,
    /// Separación (px lógicos) entre el borde superior de la pantalla y la isla.
    pub top_margin: u32,
    /// Color de acento (#rrggbb).
    pub accent: String,
    /// "auto" | "es" | "en".
    pub language: String,
    /// IDs de módulos desactivados.
    pub disabled_modules: Vec<String>,
    /// Orden de las pestañas de la isla (ids de módulo). Los que no estén van al final por su orden por defecto.
    pub module_order: Vec<String>,
    /// "auto" | "light" | "dark".
    pub theme: String,
    /// Formato de la hora de la isla: "12" | "24".
    pub time_format: String,
    /// Sin animaciones (por defecto se animan siempre, aunque Windows tenga los efectos de animación apagados).
    pub reduce_motion: bool,
    /// Ocultar todo mientras hay una app en pantalla completa (juegos, vídeo).
    pub hide_on_fullscreen: bool,
    pub island: IslandCfg,
    pub dock: DockCfg,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            autostart: false,
            hover_expand: true,
            wheel_volume: true,
            top_margin: 0,
            accent: DEFAULT_ACCENT.into(),
            language: "auto".into(),
            disabled_modules: Vec::new(),
            module_order: Vec::new(),
            theme: "auto".into(),
            time_format: "12".into(),
            reduce_motion: false,
            hide_on_fullscreen: true,
            island: IslandCfg::default(),
            dock: DockCfg::default(),
        }
    }
}

fn clean_monitors(list: &mut Vec<String>) {
    list.retain(|m| !m.is_empty() && m.len() <= 128);
    list.sort();
    list.dedup();
    list.truncate(8);
}

fn valid_accent(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

impl Config {
    /// Corrige valores fuera de rango o mal formados.
    pub fn sanitize(&mut self) {
        self.top_margin = self.top_margin.min(64);
        if !valid_accent(&self.accent) {
            self.accent = DEFAULT_ACCENT.into();
        }
        if !matches!(self.language.as_str(), "auto" | "es" | "en") {
            self.language = "auto".into();
        }
if !matches!(self.island.edge.as_str(), "top" | "left" | "right") {
            self.island.edge = "top".into();
        }
        if !self.island.side_pos.is_finite() {
            self.island.side_pos = 0.3;
        }
        self.island.side_pos = self.island.side_pos.clamp(0.0, 1.0);
        self.island.offset_x = self.island.offset_x.clamp(-4000, 4000);
        self.disabled_modules
            .retain(|m| !m.is_empty() && m.len() <= 64);
        self.disabled_modules.sort();
        self.disabled_modules.dedup();
        self.disabled_modules.truncate(64);
        self.module_order.retain(|m| !m.is_empty() && m.len() <= 64);
        let mut seen = std::collections::HashSet::new();
        self.module_order.retain(|m| seen.insert(m.clone()));
        self.module_order.truncate(64);
        if !matches!(self.theme.as_str(), "auto" | "light" | "dark") {
            self.theme = "auto".into();
        }
        if !matches!(self.time_format.as_str(), "12" | "24") {
            self.time_format = "12".into();
        }
        // Isla
        if !matches!(self.island.align.as_str(), "center" | "left" | "right") {
            self.island.align = "center".into();
        }
        self.island.offset_x = self.island.offset_x.clamp(-2000, 2000);
        self.island.expand_delay_ms = self.island.expand_delay_ms.min(3000);
        clean_monitors(&mut self.island.monitors);
        self.island.per_monitor.retain(|k, _| !k.is_empty() && k.len() <= 128);
        while self.island.per_monitor.len() > 8 {
            let k = self.island.per_monitor.keys().next_back().cloned().unwrap_or_default();
            self.island.per_monitor.remove(&k);
        }
        self.island.per_monitor.values_mut().for_each(Placement::sanitize);
        // Barra de tareas
        clean_monitors(&mut self.dock.monitors);
        self.dock.pinned.retain(|p| !p.path.trim().is_empty());
        self.dock.pinned.truncate(24);
        for p in &mut self.dock.pinned {
            p.name.truncate(60);
            p.path.truncate(520);
            p.args.truncate(260);
            if p.name.trim().is_empty() {
                let file = p.path.rsplit(['/', '\\']).next().unwrap_or("");
                let stem = file.rsplit_once('.').map(|(a, _)| a).unwrap_or(file);
                p.name = if stem.is_empty() { "App".into() } else { stem.to_string() };
            }
        }
    }

    /// Aplica un parche parcial (JSON) y devuelve la nueva configuración.
    pub fn with_patch(&self, patch: Value) -> Result<Config, String> {
        let mut base = serde_json::to_value(self).map_err(|e| e.to_string())?;
        let (Some(b), Some(p)) = (base.as_object_mut(), patch.as_object()) else {
            return Err("el parche debe ser un objeto".into());
        };
        for (k, v) in p {
            merge(b, k, v);
        }
        let mut next: Config = serde_json::from_value(base).map_err(|e| e.to_string())?;
        next.sanitize();
        Ok(next)
    }
}

/// Inserta `v` en `base[k]`; los objetos se fusionan campo a campo y lo demás se reemplaza.
fn merge(base: &mut serde_json::Map<String, Value>, k: &str, v: &Value) {
    match (base.get_mut(k), v) {
        (Some(Value::Object(dst)), Value::Object(src)) => {
            for (k2, v2) in src {
                merge(dst, k2, v2);
            }
        }
        _ => {
            base.insert(k.to_string(), v.clone());
        }
    }
}

/// Carpeta de datos: `%APPDATA%\blannn` (o una alternativa razonable).
pub fn data_dir() -> PathBuf {
    std::env::var_os("APPDATA")
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("blannn")
}

pub fn load(path: &Path) -> Config {
    let mut cfg: Config = std::fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    cfg.sanitize();
    cfg
}

pub fn save(path: &Path, cfg: &Config) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_validos() {
        let mut c = Config::default();
        c.sanitize();
        assert!(valid_accent(&c.accent));
    }

    #[test]
    fn parche_valida() {
        let c = Config::default();
        let n = c
            .with_patch(json!({
                "top_margin": 999,
                "accent": "rojo",
                "language": "fr",
                "disabled_modules": ["b", "a", "a", ""],
                "module_order": ["x", "y", "x", ""]
            }))
            .unwrap();
        assert_eq!(n.top_margin, 64);
        assert_eq!(n.accent, DEFAULT_ACCENT);
        assert_eq!(n.language, "auto");
        assert_eq!(n.disabled_modules, vec!["a", "b"]);
        assert_eq!(n.module_order, vec!["x", "y"]);
    }

    #[test]
    fn parche_anidado_se_fusiona_y_valida() {
        let c = Config::default();
        let n = c
            .with_patch(json!({
                "island": {"align": "left", "offset_x": 99999},
                "dock": {"pinned": [{"path": "C:\\x\\app.exe"}, {"path": "  "}]},
                "theme": "neon"
            }))
            .unwrap();
        assert_eq!(n.island.align, "left");
        assert_eq!(n.island.offset_x, 2000);
        assert!(n.island.enabled, "campos no enviados se conservan");
        assert_eq!(n.island.expand_delay_ms, 450);
        assert_eq!(n.dock.pinned.len(), 1);
        assert_eq!(n.dock.pinned[0].name, "app");
        assert_eq!(n.theme, "auto");
    }

    #[test]
    fn config_antigua_con_claude_se_carga() {
        let c: Config = serde_json::from_str(r##"{"claude_port":47821,"claude_token":"x","side":{"enabled":true},"accent":"#112233"}"##).unwrap();
        assert_eq!(c.accent, "#112233");
    }

    #[test]
    fn parche_con_tipo_incorrecto_falla() {
        let c = Config::default();
        assert!(c.with_patch(json!({"top_margin": "mucho"})).is_err());
        assert!(c.with_patch(json!(5)).is_err());
    }

    #[test]
    fn guardar_y_cargar() {
        let dir = std::env::temp_dir().join(format!("blannn-test-{}-1", std::process::id()));
        let p = dir.join("config.json");
        let mut c = Config::default();
        c.sanitize();
        c.accent = "#112233".into();
        save(&p, &c).unwrap();
        assert_eq!(load(&p), c);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn archivo_corrupto_usa_defaults() {
        let dir = std::env::temp_dir().join(format!("blannn-test-{}-2", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("config.json");
        std::fs::write(&p, "{ no es json").unwrap();
        let c = load(&p);
        assert_eq!(c.accent, DEFAULT_ACCENT);
        let _ = std::fs::remove_dir_all(dir);
    }
}
