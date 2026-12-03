/**
 * Backend simulado para desarrollar la interfaz en un navegador normal:
 *   npm run dev:web   →   http://localhost:1420
 * Solo se carga en desarrollo y fuera de Tauri.
 */
import type { AppConfig, ClaudeSession, MediaInfo, RunningApp } from "./types";

type Cb = (p: never) => void;
const listeners = new Map<string, Set<Cb>>();
export function emit(event: string, payload: unknown): void {
  listeners.get(event)?.forEach((cb) => (cb as (p: unknown) => void)(payload));
}
export function mockOn<T>(event: string, cb: (p: T) => void): Promise<() => void> {
  const set = listeners.get(event) ?? new Set();
  set.add(cb as Cb);
  listeners.set(event, set);
  return Promise.resolve(() => set.delete(cb as Cb));
}

const art = (a: string, b: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${a}'/><stop offset='1' stop-color='${b}'/></linearGradient></defs><rect width='160' height='160' fill='url(#g)'/><circle cx='110' cy='50' r='34' fill='rgba(255,255,255,.28)'/></svg>`,
  )}`;

const tracks = [
  { title: "Midnight Drive", artist: "Neon Harbor", album: "City Lights", app: "Spotify.exe", durationMs: 214000, art: art("#ff6a88", "#4b2a8f") },
  { title: "Cálido Verano", artist: "Las Olas", album: "Marea", app: "chrome.exe", durationMs: 188000, art: art("#ffd36e", "#ff7a45") },
];
let ti = 0;
let media: MediaInfo = { active: true, ...tracks[0], playing: true, canPrev: true, canNext: true, canSeek: true, positionMs: 61000 };
let vol = { level: 0.46, muted: false };
let hooks = false;
let sessions: ClaudeSession[] = [];
let cfg: AppConfig & { claude_token?: string } = {
  autostart: false, hover_expand: true, wheel_volume: true, top_margin: 0,
  accent: "#e8c5e5", language: "auto", glass: "high", theme: "light", time_format: "12", reduce_motion: false, weather: { name: "Antofagasta", lat: -23.65, lon: -70.4, unit: "c" }, hide_on_fullscreen: true,
  disabled_modules: [], claude_port: 47821,
  island: { enabled: true, monitors: [], align: "center", offset_x: 0, expand_delay_ms: 450, click_through: true, notch: true, auto_hide: false, edge: "top", side_pos: 0.3 },
  dock: {
    enabled: true, monitors: [], magnify: true, show_running: true, replace_taskbar: true, reserve: false, auto_hide: true,
    pinned: [
      { name: "Brave", path: "C:\\Apps\\brave.exe", args: "" },
      { name: "Discord", path: "C:\\Apps\\discord.exe", args: "" },
      { name: "Code", path: "C:\\Apps\\code.exe", args: "" },
    ],
  },
  side: { enabled: true, monitors: [], edge: "right", view: "both", context_window: 200000 },
};
let running: RunningApp[] = [
  { exe: "C:\\Apps\\brave.exe", name: "brave", title: "Nueva pestaña - Brave", hwnd: 1, count: 2, focused: true, windows: [{ hwnd: 1, title: "Nueva pestaña - Brave" }, { hwnd: 11, title: "Claude - Brave" }] },
  { exe: "C:\\Apps\\spotify.exe", name: "spotify", title: "Midnight Drive - Neon Harbor", hwnd: 2, count: 1, focused: false, windows: [{ hwnd: 2, title: "Midnight Drive - Neon Harbor" }] },
  { exe: "C:\\Apps\\notepad.exe", name: "notepad", title: "notas.txt", hwnd: 3, count: 1, focused: false, windows: [{ hwnd: 3, title: "notas.txt" }] },
];

const radioState = { wifi: true, bluetooth: false };
let brightnessPct = 70;
const mixerApps = [
  { exe: "C:\\Apps\\brave.exe", name: "brave", volume: 0.8, muted: false },
  { exe: "C:\\Apps\\spotify.exe", name: "spotify", volume: 0.55, muted: false },
  { exe: "C:\\Apps\\discord.exe", name: "discord", volume: 0.3, muted: true },
];

let outs = [
  { id: "a", name: "Altavoces (Realtek Audio)", default: true },
  { id: "b", name: "Monitor LG (HDMI)", default: false },
  { id: "c", name: "Auriculares (WH-1000XM5)", default: false },
];
const wireless = [
  { id: "1", name: "WH-1000XM5", kind: "audio", battery: 82, connected: true },
  { id: "2", name: "MX Master 3S", kind: "mouse", battery: 18, connected: true },
  { id: "3", name: "Keychron K3", kind: "keyboard", battery: 55, connected: false },
];

const pushMedia = () => {
  emit("media:info", media);
  emit("media:thumb", tracks[ti].art);
};
setInterval(() => emit("audio:level", media.playing ? 0.25 + Math.random() * 0.6 : 0), 90);
const pushClaude = () => emit("claude:update", sessions);

const userModule = `
export default {
  id: "hola", name: { es: "Hola", en: "Hello" }, icon: "puzzle", order: 60,
  create({ h }) {
    return { panel: h("div", { style: "display:grid;place-items:center;height:100%;font-size:18px" }, "Módulo de usuario cargado ✓"), priority: () => 0 };
  },
};`;

export async function mockCall<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = ((): unknown => {
    switch (cmd) {
      case "get_config": return cfg;
      case "set_config": {
        const p = args.patch as Record<string, unknown>;
        const next = { ...cfg } as Record<string, unknown>;
        for (const [k, v] of Object.entries(p)) {
          const cur = next[k];
          next[k] = v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object" ? { ...(cur as object), ...(v as object) } : v;
        }
        cfg = next as unknown as typeof cfg;
        setTimeout(() => emit("blannn:config-changed", null), 0);
        return cfg;
      }
      case "overlay_info": return { label: "main", monitor: "VG248", index: 0, primary: true, width: window.innerWidth, height: window.innerHeight, scale: 1, insets: [0, 0, 0, 48] };
      case "overlay_regions": (window as unknown as Record<string, unknown>).__regions = args.regions; return null;
      case "overlay_capture": return null;
      case "monitors_list": return [{ id: "VG248", label: "1 · VG248", primary: true, width: 1920, height: 1080 }, { id: "LG", label: "2 · LG FULL HD", primary: false, width: 1920, height: 1080 }];
      case "apps_running": return running;
      case "apps_icons": return {};
      case "app_focus": running = running.map((a) => ({ ...a, focused: a.hwnd === Number(args.hwnd) })); emit("apps:update", running); return null;
      case "app_launch": return null;
      case "island_ready": case "quit_app": case "open_modules_dir": return null;
      case "app_info": return { version: "0.1.0-dev", dataDir: "C:\\Users\\tú\\AppData\\Roaming\\blannn", modulesDir: "" };
      case "list_user_modules": return [{ id: "hola", source: userModule }];
      case "media_get": return { info: media, thumb: tracks[ti].art };
      case "media_cmd": {
        if (args.cmd === "play_pause") media = { ...media, playing: !media.playing };
        if (args.cmd === "next" || args.cmd === "prev") {
          ti = (ti + 1) % tracks.length;
          media = { ...media, ...tracks[ti], positionMs: 0 };
        }
        pushMedia();
        return null;
      }
      case "media_seek": media = { ...media, positionMs: Number(args.positionMs) }; pushMedia(); return null;
      case "volume_get": return vol;
      case "volume_set": vol = { level: Number(args.level), muted: false }; return vol;
      case "volume_mute": vol = { ...vol, muted: Boolean(args.muted) }; return vol;
      case "claude_info": return { running: true, port: 47821, error: null, hooks_installed: hooks };
      case "claude_sessions": return sessions;
      case "claude_limits": return { fiveHour: { pct: 73, resetsAt: Math.floor(Date.now() / 1000) + 51 * 60 }, sevenDay: { pct: 7, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 } };
      case "start_menu": return null;
      case "ui_log": return null;
      case "open_url": return null;
      case "sys_stats": return { cpu: 0.2 + Math.random() * 0.4, ram: 0.58, battery: null };
      case "radios_get": return { wifi: radioState.wifi, bluetooth: radioState.bluetooth };
      case "radio_set": radioState[(args as { kind: "wifi" | "bluetooth" }).kind] = (args as { on: boolean }).on; return { wifi: radioState.wifi, bluetooth: radioState.bluetooth };
      case "brightness_get": return brightnessPct;
      case "brightness_set": brightnessPct = (args as { percent: number }).percent; return true;
      case "mixer_list": return mixerApps;
      case "mixer_set": {
        const a = args as { exe: string; volume?: number; muted?: boolean };
        const m = mixerApps.find((x) => x.exe === a.exe);
        if (m) { if (a.volume !== undefined) m.volume = a.volume; if (a.muted !== undefined) m.muted = a.muted; }
        return null;
      }
      case "audio_outputs": return outs;
      case "audio_set_output": outs = outs.map((o) => ({ ...o, default: o.id === (args as { id: string }).id })); return null;
      case "wireless_devices": return wireless;
      case "open_settings": emit("blannn:open-settings", null); return null;
      case "claude_install_hooks": hooks = true; return "C:\\Users\\tú\\.claude\\settings.json";
      case "claude_remove_hooks": hooks = false; return 8;
      default: throw new Error(`mock: comando no implementado: ${cmd}`);
    }
  })();
  return r as T;
}

// Utilidades para probar a mano desde la consola: __blannnMock.claude("working")
const now = () => Date.now();
(window as unknown as Record<string, unknown>).__blannnMock = {
  claude(status: "idle" | "working" | "attention" | "none") {
    sessions =
      status === "none"
        ? []
        : [
            {
              id: "s1", project: "blannn", cwd: "C:\\proyectos\\blannn", status,
              tool: status === "working" ? "Bash" : null,
              detail: status === "working" ? "npm run build:web" : null,
              message: status === "attention" ? "Claude necesita permiso para ejecutar Bash" : null,
              since_ms: now() - 83000, updated_ms: now(),
              usage: { input: 1240, output: 18200, cacheRead: 842000, cacheCreation: 61000, context: 96400, model: "claude-sonnet-5-5", messages: 42 },
            },
            { id: "s2", project: "api-gateway", cwd: "", status: "idle", tool: null, detail: null, message: null, since_ms: now() - 600000, updated_ms: now() - 30000,
              usage: { input: 310, output: 4100, cacheRead: 120000, cacheCreation: 9000, context: 152000, model: "claude-opus-5-5", messages: 11 } },
          ];
    pushClaude();
  },
  media(p: Partial<MediaInfo>) { media = { ...media, ...p }; pushMedia(); },
  emit,
};
setTimeout(pushMedia, 300);
