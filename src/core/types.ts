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
export interface PinnedApp {
  name: string;
  path: string;
  args: string;
}
export interface IslandPlace {
  edge: "top" | "left" | "right";
  align: "center" | "left" | "right";
  offset_x: number;
  side_pos: number;
}
export interface IslandCfg {
  /** Con esto activo todos los monitores usan la misma posición; si no, cada uno tiene la suya. */
  sync_monitors: boolean;
  per_monitor: Record<string, IslandPlace>;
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
export interface AppConfig {
  autostart: boolean;
  hover_expand: boolean;
  wheel_volume: boolean;
  top_margin: number;
  accent: string;
  language: "auto" | "es" | "en";
  theme: "auto" | "light" | "dark";
  time_format: "12" | "24";
  reduce_motion: boolean;
  hide_on_fullscreen: boolean;
  disabled_modules: string[];
  /** Orden de las pestañas de la isla (ids de módulo). */
  module_order: string[];
  island: IslandCfg;
  dock: DockCfg;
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
