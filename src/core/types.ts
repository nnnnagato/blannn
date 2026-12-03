export interface MediaInfo {
  active: boolean;
  title: string;
  artist: string;
  album: string;
  app: string;
  playing: boolean;
  canPrev: boolean;
  canNext: boolean;
  canSeek: boolean;
  durationMs: number;
  positionMs: number;
}
export interface MediaSnapshot {
  info: MediaInfo;
  thumb: string | null;
}
export interface VolumeState {
  level: number;
  muted: boolean;
}
export type ClaudeStatus = "idle" | "working" | "attention";
export interface ClaudeUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  /** Tokens que ocupa el contexto ahora. */
  context: number;
  model: string | null;
  messages: number;
}
export interface ClaudeSession {
  id: string;
  project: string;
  cwd: string;
  status: ClaudeStatus;
  tool: string | null;
  detail: string | null;
  message: string | null;
  since_ms: number;
  updated_ms: number;
  usage: ClaudeUsage;
}
/** Límites de la cuenta (ventana de 5 h y semanal). `resetsAt` en segundos epoch. */
export interface ClaudeLimit {
  pct: number;
  resetsAt: number | null;
}
export interface ClaudeLimits {
  fiveHour: ClaudeLimit | null;
  sevenDay: ClaudeLimit | null;
}
export interface ClaudeInfo {
  running: boolean;
  port: number;
  error: string | null;
  hooks_installed: boolean;
}

export interface PinnedApp {
  name: string;
  path: string;
  args: string;
}
export interface IslandCfg {
  enabled: boolean;
  monitors: string[];
  align: "center" | "left" | "right";
  offset_x: number;
  expand_delay_ms: number;
  click_through: boolean;
  notch: boolean;
  auto_hide: boolean;
  edge: "top" | "left" | "right";
  side_pos: number;
}
export interface DockCfg {
  enabled: boolean;
  monitors: string[];
  magnify: boolean;
  show_running: boolean;
  replace_taskbar: boolean;
  reserve: boolean;
  auto_hide: boolean;
  pinned: PinnedApp[];
}
export interface SideCfg {
  enabled: boolean;
  monitors: string[];
  edge: "left" | "right";
  view: "both" | "session" | "tokens";
  context_window: number;
}
export interface AppConfig {
  autostart: boolean;
  hover_expand: boolean;
  wheel_volume: boolean;
  top_margin: number;
  accent: string;
  language: "auto" | "es" | "en";
  glass: "high" | "low";
  theme: "auto" | "light" | "dark";
  time_format: "12" | "24";
  reduce_motion: boolean;
  weather: { name: string; lat: number; lon: number; unit: "c" | "f" };
  hide_on_fullscreen: boolean;
  disabled_modules: string[];
  claude_port: number;
  island: IslandCfg;
  dock: DockCfg;
  side: SideCfg;
}
export type ConfigPatch = { [K in keyof AppConfig]?: AppConfig[K] extends object ? Partial<AppConfig[K]> : AppConfig[K] };

export interface AppInfo {
  version: string;
  dataDir: string;
  modulesDir: string;
}
export interface UserModuleSource {
  id: string;
  source: string;
}
/** Datos de la ventana overlay (una por monitor). Tamaños en px lógicos. */
export interface OverlayInfo {
  label: string;
  monitor: string;
  index: number;
  primary: boolean;
  width: number;
  height: number;
  scale: number;
  /** Márgenes de la barra de Windows: izquierda, arriba, derecha, abajo. */
  insets: [number, number, number, number];
}
export interface MonitorInfo {
  id: string;
  label: string;
  primary: boolean;
  width: number;
  height: number;
}
export interface RunningApp {
  exe: string;
  name: string;
  title: string;
  hwnd: number;
  count: number;
  focused: boolean;
  windows: Array<{ hwnd: number; title: string }>;
}
