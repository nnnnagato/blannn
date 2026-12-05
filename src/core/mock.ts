/**
 * Backend simulado para desarrollar la interfaz en un navegador normal:
 *   npm run dev:web   →   http://localhost:1420
 * Solo se carga en desarrollo y fuera de Tauri.
 */
import type { AppConfig, MediaInfo, RunningApp } from "./types";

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
let cfg: AppConfig = {
  autostart: false, hover_expand: true, wheel_volume: true, top_margin: 0,
  accent: "#e8c5e5", language: "auto", theme: "light", time_format: "12", reduce_motion: false, hide_on_fullscreen: true,
  disabled_modules: [], module_order: [],
  island: { sync_monitors: false, per_monitor: {}, enabled: true, monitors: [], align: "center", offset_x: 0, expand_delay_ms: 450, click_through: true, notch: true, auto_hide: false, edge: "top", side_pos: 0.3 },
  dock: {
    enabled: true, monitors: [], magnify: true, show_running: true, replace_taskbar: true, reserve: false, auto_hide: true,
    pinned: [
      { name: "Brave", path: "C:\\Apps\\brave.exe", args: "" },
      { name: "Discord", path: "C:\\Apps\\discord.exe", args: "" },
      { name: "Code", path: "C:\\Apps\\code.exe", args: "" },
    ],
  },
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

let bgApps = [
  { exe: "C:\\Apps\\spotify.exe", name: "Spotify", procs: 6, visible: false, memMb: 412 },
  { exe: "C:\\Apps\\discord.exe", name: "Discord", procs: 7, visible: false, memMb: 538 },
  { exe: "C:\\Apps\\brave.exe", name: "brave", procs: 14, visible: true, memMb: 1260 },
];

const clips = [
  { id: 3, text: "npm run tauri build -- --bundles nsis", pinned: true },
  { id: 2, text: "https://github.com/nnnagato/blannn/releases", pinned: false },
  { id: 1, text: "Reunión con el equipo a las 16:00, sala 2", pinned: false },
];
let outs = [
  { id: "a", name: "Altavoces (Realtek Audio)", default: true },
  { id: "b", name: "Monitor LG (HDMI)", default: false },
  { id: "c", name: "Auriculares (WH-1000XM5)", default: false },
];

const pushMedia = () => {
  emit("media:info", media);
  emit("media:thumb", tracks[ti].art);
};
setInterval(() => emit("audio:level", media.playing ? 0.25 + Math.random() * 0.6 : 0), 90);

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
      case "start_menu": return null;
      case "text_focus": return null;
      case "ui_log": return null;
      case "open_url": return null;
      case "sys_stats": return { cpu: 0.2 + Math.random() * 0.4, ram: 0.58, battery: null };
      case "radios_get": return { wifi: radioState.wifi, bluetooth: radioState.bluetooth };
      case "radio_set": radioState[(args as { kind: "wifi" | "bluetooth" }).kind] = (args as { on: boolean }).on; return { wifi: radioState.wifi, bluetooth: radioState.bluetooth };
      case "brightness_get": return brightnessPct;
      case "brightness_set": brightnessPct = (args as { percent: number }).percent; return true;
      case "mixer_list": return mixerApps;
      case "media_volume": return mixerApps[1];
      case "bg_apps": return bgApps;
      case "bg_app_close": bgApps = bgApps.filter((x) => x.exe !== (args as { exe: string }).exe); return 1;
      case "mixer_set": {
        const a = args as { exe: string; volume?: number; muted?: boolean };
        const m = mixerApps.find((x) => x.exe === a.exe);
        if (m) { if (a.volume !== undefined) m.volume = a.volume; if (a.muted !== undefined) m.muted = a.muted; }
        return null;
      }
      case "launcher_search": {
        const all = ["Visual Studio Code", "Spotify", "Discord", "Brave", "Bloc de notas", "Calculadora"];
        const q = String((args as { query: string }).query).toLowerCase();
        return all.filter((n) => n.toLowerCase().includes(q)).map((n) => ({ name: n, path: `C:\Apps\${n}.exe`, lnk: `C:\Menu\${n}.lnk` }));
      }
      case "launcher_launch": return null;
      case "clipboard_list": return clips;
      case "clipboard_use": case "clipboard_pin": case "clipboard_remove": case "clipboard_clear": return null;
      case "audio_outputs": return outs;
      case "audio_set_output": outs = outs.map((o) => ({ ...o, default: o.id === (args as { id: string }).id })); return null;
      case "open_settings": emit("blannn:open-settings", null); return null;
      default: throw new Error(`mock: comando no implementado: ${cmd}`);
    }
  })();
  return r as T;
}

// Utilidades para probar a mano desde la consola: __blannnMock.media({ playing: false })
(window as unknown as Record<string, unknown>).__blannnMock = {
  media(p: Partial<MediaInfo>) { media = { ...media, ...p }; pushMedia(); },
  emit,
};
setTimeout(pushMedia, 300);
