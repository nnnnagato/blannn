import "./styles/fonts.css";
import "./styles/theme.css";
import "./styles/island.css";
import "./styles/dock.css";
import "./styles/side.css";
import "./styles/settings.css";
import { call, on, isTauri } from "./core/ipc";
import { ConfigStore } from "./core/config";
import { Island } from "./core/island";
import { Dock } from "./core/dock";
import { Side } from "./core/side";
import { SettingsWindow } from "./core/settings-window";
import { RegionHub } from "./core/regions";
import { VolumeService } from "./core/volume";
import { autoLens } from "./core/glass";
import { allModules, loadUserModules } from "./core/registry";
import { h, icon, registerIcon } from "./core/dom";
import { getLang, t } from "./core/i18n";
import type { Host } from "./core/host";
import type { IslandApi, ModuleContext } from "./core/module";
import type { OverlayInfo } from "./core/types";

/** Pide los datos de esta ventana; Rust puede tardar un instante en tenerlos. */
async function fetchInfo(): Promise<OverlayInfo | null> {
  for (let i = 0; i < 25; i++) {
    try {
      const info = await call<OverlayInfo | null>("overlay_info");
      if (info) return info;
    } catch {
      /* reintenta */
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return null;
}

const wanted = (list: string[], monitor: string) => list.length === 0 || list.includes(monitor);

async function boot(): Promise<void> {
  const stage = document.getElementById("stage");
  if (!stage) throw new Error("falta el contenedor #stage");
  if (!isTauri) document.body.classList.add("dev");

  const config = new ConfigStore();
  await config.load();
  config.watchSystemTheme();
  autoLens();
  await loadUserModules();

  const hub = new RegionHub();
  void on<string | null>("blannn:over", (id) => hub.setOver(id));

  const first = await fetchInfo();
  if (!first) {
    // Esta ventana ya no corresponde a ningún monitor (se cerrará desde Rust).
    console.warn("[blannn] la ventana no tiene monitor asignado");
    return;
  }
  const host: Host = { hub, config, info: first };

  const volume = new VolumeService();
  const makeCtx = (island: IslandApi): ModuleContext => ({
    call, on, config, island, volume, h, icon, registerIcon, t, lang: getLang,
  });

  let island: Island | null = null;
  let dock: Dock | null = null;
  let side: Side | null = null;

  const mount = (id: string): HTMLElement => {
    const el = document.createElement("div");
    el.id = id;
    stage.append(el);
    return el;
  };

  // La ventana de Ajustes se abre solo en la superposición del monitor principal.
  const settingsWin = new SettingsWindow(mount("settings-win"), host, () => island?.reload());

  /** Crea o destruye cada superficie según la configuración y el monitor de esta ventana. */
  const apply = (): void => {
    const c = config.value;
    document.documentElement.classList.toggle("reduce-motion", c.reduce_motion);
    const mon = host.info.monitor;

    const wantIsland = c.island.enabled && wanted(c.island.monitors, mon);
    if (wantIsland && !island) {
      island = new Island(mount("island"), host, makeCtx, allModules);
      void island.start();
    } else if (!wantIsland && island) {
      island.dispose();
      document.getElementById("island")?.remove();
      island = null;
    } else island?.layout();

    // Si reemplaza la barra de Windows, el dock va en todos los monitores (si no, alguno se quedaría sin barra).
    const wantDock = c.dock.enabled && (c.dock.replace_taskbar || wanted(c.dock.monitors, mon));
    if (wantDock && !dock) dock = new Dock(mount("dock"), host);
    else if (!wantDock && dock) {
      dock.dispose();
      document.getElementById("dock")?.remove();
      dock = null;
    } else if (dock) {
      dock.layout();
      dock.rebuild();
    }

    // Si la isla vive en el mismo costado, el panel de Claude va dentro de la isla (no se superponen).
    const wantSide = c.side.enabled && !c.disabled_modules.includes("claude") && wanted(c.side.monitors, mon) && !(wantIsland && c.island.edge === c.side.edge);
    if (wantSide && !side) side = new Side(mount("side"), host);
    else if (!wantSide && side) {
      side.dispose();
      document.getElementById("side")?.remove();
      side = null;
    } else if (side) {
      side.layout();
      side.refresh();
    }

    // Si no hay isla, nadie más avisa de que la ventana está lista.
    if (!island) void call("island_ready").catch(() => {});
  };

  apply();
  report(`[ui] prefers-reduced-motion=${matchMedia("(prefers-reduced-motion: reduce)").matches} reduce_motion=${config.value.reduce_motion}`);

  let lastLang = config.value.language;
  config.subscribe((c) => {
    if (c.language !== lastLang) {
      lastLang = c.language;
      island?.rebuildAll();
    }
    apply();
  });

  // Cambió el monitor/área de trabajo (p. ej. la barra de Windows se ocultó): recoloca todo.
  void on("blannn:overlays-changed", async () => {
    const info = await fetchInfo();
    if (!info) return;
    host.info = info;
    hub.resend();
    apply();
  });
  // Aparecer/desaparecer suave (pantalla completa, atajo de ocultar): la ventana se oculta tras el desvanecido.
  void on<boolean>("blannn:vis", (visible) => stage.classList.toggle("gone", !visible));
  void on("blannn:config-changed", () => void config.reload());
  void on("blannn:open-settings", () => {
    if (host.info.primary) settingsWin.open();
  });
}

// Los errores de la interfaz se guardan en %APPDATA%\\blannn\\blannn.log (ayuda a diagnosticar un monitor en blanco).
const report = (msg: string) => void call("ui_log", { msg }).catch(() => {});
window.addEventListener("error", (e) => report(`error: ${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => report(`promesa rechazada: ${String((e.reason as Error)?.stack ?? e.reason)}`));

boot().catch((err) => {
  report(`error fatal: ${String((err as Error)?.stack ?? err)}`);
  console.error("[blannn] error fatal al iniciar", err);
});

// Evita el menú contextual del navegador y la selección de texto (es una superposición, no una página).
window.addEventListener("contextmenu", (e) => e.preventDefault());
