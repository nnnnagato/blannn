//! Configuración persistente (`%APPDATA%\blannn\config.json`).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const DEFAULT_PORT: u16 = 47821;
pub const DEFAULT_ACCENT: &str = "#e8c5e5";

/// App fijada en la barra de tareas.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct PinnedApp {
    pub name: String,
    pub path: String,
    pub args: String,
}

/// Isla superior (notch pegado al borde de arriba).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct IslandCfg {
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

/// Ciudad para el clima (se elige en Ajustes; vacío = sin clima).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct WeatherCfg {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    /// "c" | "f".
    pub unit: String,
}

impl Default for WeatherCfg {
    fn default() -> Self {
        Self { name: String::new(), lat: 0.0, lon: 0.0, unit: "c".into() }
    }
}

/// Barra lateral de uso de Claude.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct SideCfg {
    pub enabled: bool,
    pub monitors: Vec<String>,
    /// "right" | "left".
    pub edge: String,
    /// Qué mostrar: "both" | "session" | "tokens".
    pub view: String,
    /// Tamaño de la ventana de contexto (tokens) para calcular el porcentaje.
    pub context_window: u32,
}

impl Default for SideCfg {
    fn default() -> Self {
        Self {
            enabled: true,
            monitors: Vec::new(),
            edge: "right".into(),
            view: "both".into(),
            context_window: 200_000,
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
    /// Calidad del efecto liquid glass: "high" (refracción SVG) | "low" (solo desenfoque).
    pub glass: String,
    /// IDs de módulos desactivados.
    pub disabled_modules: Vec<String>,
    pub claude_port: u16,
    pub claude_token: String,
    /// "auto" | "light" | "dark".
    pub theme: String,
    /// Formato de la hora de la isla: "12" | "24".
    pub time_format: String,
    /// Sin animaciones (por defecto se animan siempre, aunque Windows tenga los efectos de animación apagados).
    pub reduce_motion: bool,
    pub weather: WeatherCfg,
    /// Ocultar todo mientras hay una app en pantalla completa (juegos, vídeo).
    pub hide_on_fullscreen: bool,
    pub island: IslandCfg,
    pub dock: DockCfg,
    pub side: SideCfg,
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
            glass: "high".into(),
            disabled_modules: Vec::new(),
            claude_port: DEFAULT_PORT,
            claude_token: String::new(),
            theme: "auto".into(),
            time_format: "12".into(),
            reduce_motion: false,
            weather: WeatherCfg::default(),
            hide_on_fullscreen: true,
            island: IslandCfg::default(),
            dock: DockCfg::default(),
            side: SideCfg::default(),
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

pub fn new_token() -> String {
    let mut buf = [0u8; 16];
    if getrandom::getrandom(&mut buf).is_err() {
        // Último recurso: mezcla de hora y dirección de pila (no criptográfico).
        let t = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(1);
        buf.copy_from_slice(&t.to_le_bytes());
    }
    buf.iter().map(|b| format!("{b:02x}")).collect()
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
        if !matches!(self.glass.as_str(), "high" | "low") {
            self.glass = "high".into();
        }
        if self.claude_port < 1024 {
            self.claude_port = DEFAULT_PORT;
        }
        self.disabled_modules
            .retain(|m| !m.is_empty() && m.len() <= 64);
        self.disabled_modules.sort();
        self.disabled_modules.dedup();
        self.disabled_modules.truncate(64);
        if self.claude_token.len() < 16 {
            self.claude_token = new_token();
        }
        if !matches!(self.theme.as_str(), "auto" | "light" | "dark") {
            self.theme = "auto".into();
        }
        self.weather.name = self.weather.name.chars().take(80).collect();
        if !self.weather.lat.is_finite() || !self.weather.lon.is_finite() {
            self.weather = WeatherCfg::default();
        }
        self.weather.lat = self.weather.lat.clamp(-90.0, 90.0);
        self.weather.lon = self.weather.lon.clamp(-180.0, 180.0);
        if !matches!(self.weather.unit.as_str(), "c" | "f") {
            self.weather.unit = "c".into();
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
        // Barra lateral
        if !matches!(self.side.edge.as_str(), "right" | "left") {
            self.side.edge = "right".into();
        }
        if !matches!(self.side.view.as_str(), "both" | "session" | "tokens") {
            self.side.view = "both".into();
        }
        self.side.context_window = self.side.context_window.clamp(10_000, 4_000_000);
        clean_monitors(&mut self.side.monitors);
    }

    /// Aplica un parche parcial (JSON) y devuelve la nueva configuración.
    /// El token nunca se puede cambiar desde la interfaz.
    pub fn with_patch(&self, patch: Value) -> Result<Config, String> {
        let mut base = serde_json::to_value(self).map_err(|e| e.to_string())?;
        let (Some(b), Some(p)) = (base.as_object_mut(), patch.as_object()) else {
            return Err("el parche debe ser un objeto".into());
        };
        for (k, v) in p {
            if k != "claude_token" {
                merge(b, k, v);
            }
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
    fn defaults_validos_y_token() {
        let mut c = Config::default();
        c.sanitize();
        assert_eq!(c.claude_token.len(), 32);
        assert!(valid_accent(&c.accent));
    }

    #[test]
    fn parche_valida_y_protege_token() {
        let mut c = Config::default();
        c.sanitize();
        let tok = c.claude_token.clone();
        let n = c
            .with_patch(json!({
                "top_margin": 999,
                "accent": "rojo",
                "language": "fr",
                "glass": "ultra",
                "claude_token": "hack",
                "claude_port": 80,
                "disabled_modules": ["b", "a", "a", ""]
            }))
            .unwrap();
        assert_eq!(n.top_margin, 64);
        assert_eq!(n.accent, DEFAULT_ACCENT);
        assert_eq!(n.language, "auto");
        assert_eq!(n.glass, "high");
        assert_eq!(n.claude_token, tok);
        assert_eq!(n.claude_port, DEFAULT_PORT);
        assert_eq!(n.disabled_modules, vec!["a", "b"]);
    }

    #[test]
    fn parche_anidado_se_fusiona_y_valida() {
        let mut c = Config::default();
        c.sanitize();
        let n = c
            .with_patch(json!({
                "island": {"align": "left", "offset_x": 99999},
                "side": {"edge": "arriba", "view": "tokens", "context_window": 5},
                "dock": {"pinned": [{"path": "C:\\x\\app.exe"}, {"path": "  "}]},
                "theme": "neon"
            }))
            .unwrap();
        assert_eq!(n.island.align, "left");
        assert_eq!(n.island.offset_x, 2000);
        assert!(n.island.enabled, "campos no enviados se conservan");
        assert_eq!(n.island.expand_delay_ms, 450);
        assert_eq!(n.side.edge, "right");
        assert_eq!(n.side.view, "tokens");
        assert_eq!(n.side.context_window, 10_000);
        assert_eq!(n.dock.pinned.len(), 1);
        assert_eq!(n.dock.pinned[0].name, "app");
        assert_eq!(n.theme, "auto");
    }

    #[test]
    fn parche_con_tipo_incorrecto_falla() {
        let c = Config::default();
        assert!(c.with_patch(json!({"top_margin": "mucho"})).is_err());
        assert!(c.with_patch(json!(5)).is_err());
    }

    #[test]
    fn guardar_y_cargar() {
        let dir = std::env::temp_dir().join(format!("blannn-test-{}", new_token()));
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
        let dir = std::env::temp_dir().join(format!("blannn-test-{}", new_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("config.json");
        std::fs::write(&p, "{ no es json").unwrap();
        let c = load(&p);
        assert_eq!(c.accent, DEFAULT_ACCENT);
        let _ = std::fs::remove_dir_all(dir);
    }
}
