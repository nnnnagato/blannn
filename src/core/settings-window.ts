import { call, on } from "./ipc";
import { h, icon, registerIcon, shortName } from "./dom";
import { emblem } from "./emblem";
import { label, t } from "./i18n";
import { allModules } from "./registry";
import { REPO } from "./meta";
import { segmented, stepper, toggle, chips } from "../ui/controls";
import { searchCity } from "./weather";
import type { Host } from "./host";
import type { AppInfo, ConfigPatch, MonitorInfo } from "./types";

registerIcon("half", '<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 4.5a7.5 7.5 0 0 1 0 15z"/>');
registerIcon("pill", '<rect x="3.2" y="8" width="17.6" height="8" rx="4"/>');
registerIcon("dockbar", '<rect x="3.2" y="14.6" width="17.6" height="5" rx="2.5"/><rect x="6.6" y="5.4" width="3.6" height="3.6" rx="1.1"/><rect x="13.8" y="5.4" width="3.6" height="3.6" rx="1.1"/>');
registerIcon("info", '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 11v5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="7.9" r="1.15"/>');
registerIcon("download", '<path d="M12 4v10m0 0l-4-4m4 4l4-4M5 18.5h14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>');

const ACCENTS = ["#e8c5e5", "#9fe3c8", "#ffbfa3", "#9fd0ff", "#ffb3d1", "#ffe29a"];

type PageId = "general" | "appearance" | "island" | "dock" | "modules" | "about";
const PAGES: Array<{ id: PageId; icon: string; color: string; key: string }> = [
  { id: "general", icon: "gear", color: "#0a84ff", key: "settings.general" },
  { id: "appearance", icon: "half", color: "#bf5af2", key: "settings.appearance" },
  { id: "island", icon: "pill", color: "#30b0c7", key: "settings.island" },
  { id: "dock", icon: "dockbar", color: "#ff9f0a", key: "settings.dock" },
  { id: "modules", icon: "puzzle", color: "#32ade6", key: "settings.modules" },
  { id: "about", icon: "info", color: "#8e8e93", key: "settings.about" },
];

/** "v0.3.1" → [0,3,1] para comparar versiones. */
const ver = (s: string): number[] => s.replace(/^v/i, "").split(/[.\-+]/).map((n) => parseInt(n, 10) || 0);
const newer = (a: string, b: string): boolean => {
  const x = ver(a);
  const y = ver(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

/**
 * Ventana de Ajustes: panel de cristal centrado con menú lateral (General, Apariencia, Isla, Barra,
 * Módulos, Acerca de). Vive sobre la superposición del monitor principal; al abrirla captura el ratón
 * en toda la pantalla (clic fuera o Escape la cierra).
 */
export class SettingsWindow {
  private scrim = h("div", { class: "sw-scrim" });
  private nav = h("nav", { class: "sw-nav" });
  private body = h("div", { class: "sw-body scroll" });
  private title = h("div", { class: "sw-title" }, t("settings.title"));
  private page: PageId = "general";
  private openNow = false;
  private info: AppInfo | null = null;
  private monitors: MonitorInfo[] = [];
  private upd: { state: "idle" | "busy" | "latest" | "new" | "error" | "norepo"; tag?: string; url?: string } = { state: "idle" };
  private offs: Array<() => void> = [];
  private closeTimer = 0;

  constructor(
    private root: HTMLElement,
    private host: Host,
    private onModulesChanged: () => void,
  ) {
    root.classList.add("sw-root");
    const close = h("button", { class: "sw-close", type: "button", "aria-label": t("settings.close"), onClick: () => this.close() }, "×");
    const win = h("div", { class: "sw-win", role: "dialog", "aria-label": t("settings.title") }, h("div", { class: "sw-head" }, this.title, close), h("div", { class: "sw-main" }, this.nav, this.body));
    win.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.scrim.append(win);
    this.scrim.addEventListener("pointerdown", () => this.close());
    root.append(this.scrim);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.openNow) this.close();
    });
    this.offs.push(
      this.host.config.subscribe(() => {
        if (this.openNow) this.renderKeep();
      }),
    );
    void on("blannn:overlays-changed", () => void this.loadMonitors());
  }

  dispose(): void {
    this.offs.forEach((f) => f());
    clearTimeout(this.closeTimer);
    this.host.hub.remove("settings");
  }

  get isOpen(): boolean {
    return this.openNow;
  }

  open(page?: PageId): void {
    if (page) this.page = page;
    clearTimeout(this.closeTimer);
    this.title.textContent = t("settings.title");
    this.renderNav();
    this.renderKeep();
    void this.loadMonitors();
    if (!this.info) {
      void call<AppInfo>("app_info")
        .then((i) => {
          this.info = i;
          if (this.openNow) this.renderKeep();
        })
        .catch(() => {});
    }
    if (this.openNow) return;
    this.openNow = true;
    const { info } = this.host;
    // Primero se declara la zona sólida (Rust captura el ratón) y después se anima.
    this.host.hub.set("settings", { x: 0, y: 0, w: info.width, h: info.height }, true);
    this.root.classList.add("show");
    requestAnimationFrame(() => requestAnimationFrame(() => this.root.classList.add("open")));
  }

  close(): void {
    if (!this.openNow) return;
    this.openNow = false;
    this.root.classList.remove("open");
    this.closeTimer = window.setTimeout(() => {
      this.root.classList.remove("show");
      this.host.hub.remove("settings");
    }, 380);
  }

  // ───────── datos ─────────

  private async loadMonitors(): Promise<void> {
    try {
      this.monitors = await call<MonitorInfo[]>("monitors_list");
    } catch {
      this.monitors = [];
    }
    if (this.openNow) this.renderKeep();
  }

  private patch = (p: ConfigPatch): void => void this.host.config.set(p).catch((e) => console.error("[blannn] config:", e));

  private async checkUpdates(): Promise<void> {
    if (!REPO) {
      this.upd = { state: "norepo" };
      return this.renderKeep();
    }
    this.upd = { state: "busy" };
    this.renderKeep();
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
      if (r.status === 404) {
        this.upd = { state: "latest" };
      } else if (!r.ok) {
        throw new Error(String(r.status));
      } else {
        const j = (await r.json()) as { tag_name?: string; html_url?: string };
        const tag = j.tag_name ?? "";
        this.upd = tag && newer(tag, this.info?.version ?? "0") ? { state: "new", tag, url: j.html_url } : { state: "latest" };
      }
    } catch {
      this.upd = { state: "error" };
    }
    this.renderKeep();
  }

  // ───────── render ─────────

  private renderNav(): void {
    this.nav.replaceChildren(
      ...PAGES.map((p) =>
        h(
          "button",
          { class: `sw-item${p.id === this.page ? " on" : ""}`, type: "button", onClick: () => this.go(p.id) },
          h("span", { class: "sw-ico", style: `background:${p.color}` }, icon(p.icon, 15)),
          t(p.key),
        ),
      ),
    );
  }

  private go(id: PageId): void {
    if (id === this.page) return;
    this.page = id;
    this.renderNav();
    this.body.classList.remove("swap");
    void this.body.offsetWidth;
    this.body.classList.add("swap");
    this.body.scrollTop = 0;
    this.render();
  }

  private renderKeep(): void {
    const top = this.body.scrollTop;
    this.render();
    this.body.scrollTop = top;
  }

  private section = (text: string) => h("div", { class: "st-sec" }, text);
  private row = (text: string, control: HTMLElement, hint?: string) =>
    h("div", { class: "st-row" }, h("div", { class: "st-lbl" }, text, hint ? h("small", {}, hint) : null), control);
  private seg = <T extends string>(opts: [T, string][], value: T, onChange: (v: T) => void) =>
    segmented<T>(opts.map(([value, label]) => ({ value, label })), value, onChange).el;

  private weatherRow(): HTMLElement {
    const w = this.host.config.value.weather;
    const input = h("input", { class: "st-input", type: "text", placeholder: t("settings.weather.ph"), value: w.name, maxlength: "60" }) as HTMLInputElement;
    const results = h("div", { class: "st-results" });
    let timer = 0;
    let seq = 0;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value;
      timer = window.setTimeout(async () => {
        const my = ++seq;
        if (q.trim().length < 2) return results.replaceChildren();
        try {
          const hits = await searchCity(q, this.host.config.value.language === "en" ? "en" : "es");
          if (my !== seq) return;
          results.replaceChildren(
            ...(hits.length
              ? hits.map((g) =>
                  h("button", { class: "st-hit", type: "button", onClick: () => {
                    results.replaceChildren();
                    input.value = g.name;
                    void this.host.config.set({ weather: { name: g.name, lat: g.lat, lon: g.lon, unit: this.host.config.value.weather.unit } });
                  } }, g.label),
                )
              : [h("div", { class: "st-none" }, t("settings.weather.none"))]),
          );
        } catch {
          if (my === seq) results.replaceChildren(h("div", { class: "st-none" }, t("settings.weather.err")));
        }
      }, 350);
    });
    return h("div", { class: "st-col" }, this.row(t("settings.weather.city"), input), results);
  }

  private monitorRow(current: string[], apply: (list: string[]) => void): HTMLElement {
    const sel = new Set(current);
    const opts = [{ value: "*", label: t("settings.monitor.all") }, ...this.monitors.map((m) => ({ value: m.id, label: m.label }))];
    return this.row(
      t("settings.monitors"),
      chips(opts, sel.size === 0 ? new Set(["*"]) : sel, (v) => {
        if (v === "*") return apply([]);
        const next = new Set(current);
        if (next.has(v)) next.delete(v);
        else next.add(v);
        apply(next.size >= this.monitors.length ? [] : [...next]);
      }),
    );
  }

  private render(): void {
    const c = this.host.config.value;
    const { row, section, seg, patch } = this;
    const tg = (v: boolean, f: (v: boolean) => void) => toggle(v, f).el;
    const kids: HTMLElement[] = [];

    if (this.page === "general") {
      kids.push(
        section(t("settings.startup")),
        row(t("settings.autostart"), tg(c.autostart, (v) => patch({ autostart: v }))),
        row(t("settings.language"), seg([["auto", t("settings.lang.auto")], ["es", "ES"], ["en", "EN"]], c.language, (v) => patch({ language: v }))),
        row(t("settings.timefmt"), seg([["12", "12 h"], ["24", "24 h"]], c.time_format, (v) => patch({ time_format: v }))),
        section(t("settings.weather")),
        this.weatherRow(),
        row(t("settings.weather.unit"), seg([["c", "°C"], ["f", "°F"]], c.weather.unit, (v) => patch({ weather: { unit: v } })), t("settings.weather.hint")),
        section(t("settings.behavior")),
        row(t("settings.hover"), tg(c.hover_expand, (v) => patch({ hover_expand: v }))),
        row(t("settings.wheel"), tg(c.wheel_volume, (v) => patch({ wheel_volume: v }))),
        row(t("settings.fullscreen"), tg(c.hide_on_fullscreen, (v) => patch({ hide_on_fullscreen: v }))),
        row(t("settings.reduce"), tg(c.reduce_motion, (v) => patch({ reduce_motion: v })), t("settings.reduce.hint")),
        section(t("settings.side")),
        row(t("settings.enabled"), tg(c.side.enabled, (v) => patch({ side: { enabled: v } }))),
        this.monitorRow(c.side.monitors, (list) => patch({ side: { monitors: list } })),
        row(t("settings.edge"), seg([["left", t("settings.edge.left")], ["right", t("settings.edge.right")]], c.side.edge, (v) => patch({ side: { edge: v } }))),
        row(t("settings.view"), seg([["both", t("settings.view.both")], ["session", t("settings.view.session")], ["tokens", t("settings.view.tokens")]], c.side.view, (v) => patch({ side: { view: v } }))),
        row(t("settings.ctxwin"), stepper({ value: c.side.context_window / 1000, min: 50, max: 1000, step: 50, fmt: (v) => `${v}k`, onChange: (v) => patch({ side: { context_window: v * 1000 } }) })),
      );
    } else if (this.page === "appearance") {
      const swatches = h("div", { class: "swatches" });
      for (const hex of ACCENTS) {
        swatches.append(h("button", { class: `swatch${c.accent.toLowerCase() === hex ? " on" : ""}`, type: "button", style: `--c:${hex}`, "aria-label": hex, onClick: () => patch({ accent: hex }) }));
      }
      const custom = h("input", { class: "color-in", type: "color", value: c.accent, "aria-label": t("settings.accent") });
      custom.addEventListener("change", () => patch({ accent: (custom as HTMLInputElement).value }));
      swatches.append(custom);
      kids.push(
        section(t("settings.appearance")),
        row(t("settings.theme"), seg([["auto", t("settings.theme.auto")], ["light", t("settings.theme.light")], ["dark", t("settings.theme.dark")]], c.theme, (v) => patch({ theme: v }))),
        row(t("settings.accent"), swatches),
        row(t("settings.glass"), seg([["high", t("settings.glass.high")], ["low", t("settings.glass.low")]], c.glass, (v) => patch({ glass: v }))),
      );
    } else if (this.page === "island") {
      kids.push(
        section(t("settings.island")),
        row(t("settings.enabled"), tg(c.island.enabled, (v) => patch({ island: { enabled: v } }))),
        this.monitorRow(c.island.monitors, (list) => patch({ island: { monitors: list } })),
        row(t("settings.ipos"), seg([["top", t("settings.ipos.top")], ["left", t("settings.ipos.left")], ["right", t("settings.ipos.right")]], c.island.edge, (v) => patch({ island: { edge: v } })), t("settings.ipos.hint")),
        row(t("settings.notch"), tg(c.island.notch, (v) => patch({ island: { notch: v } })), t("settings.notch.hint")),
        row(t("settings.autohide.island"), tg(c.island.auto_hide, (v) => patch({ island: { auto_hide: v } })), t("settings.autohide.island.hint")),
        row(t("settings.align"), seg([["left", t("settings.align.left")], ["center", t("settings.align.center")], ["right", t("settings.align.right")]], c.island.align, (v) => patch({ island: { align: v } }))),
        row(t("settings.offset"), stepper({ value: c.island.offset_x, min: -800, max: 800, step: 20, fmt: (v) => `${v} px`, onChange: (v) => patch({ island: { offset_x: v } }) }), t("settings.offset.hint")),
        row(t("settings.margin"), stepper({ value: c.top_margin, min: 0, max: 40, step: 2, fmt: (v) => `${v} px`, onChange: (v) => patch({ top_margin: v }) }), t("settings.margin.hint")),
        row(t("settings.delay"), stepper({ value: c.island.expand_delay_ms, min: 0, max: 1500, step: 50, fmt: (v) => `${v} ms`, onChange: (v) => patch({ island: { expand_delay_ms: v } }) })),
        row(t("settings.clickthrough"), tg(c.island.click_through, (v) => patch({ island: { click_through: v } })), t("settings.clickthrough.hint")),
      );
    } else if (this.page === "dock") {
      const pinned = c.dock.pinned.length
        ? h(
            "div",
            { class: "st-pinned" },
            ...c.dock.pinned.map((p, i) =>
              h("div", { class: "st-pin" }, h("span", {}, p.name || shortName(p.path)), h("button", { type: "button", "aria-label": t("dock.unpin"), onClick: () => patch({ dock: { pinned: c.dock.pinned.filter((_, j) => j !== i) } }) }, "×")),
            ),
          )
        : h("div", { class: "st-lbl" }, h("small", {}, t("settings.pinned.none")));
      kids.push(
        section(t("settings.dock")),
        row(t("settings.enabled"), tg(c.dock.enabled, (v) => patch({ dock: { enabled: v } }))),
        this.monitorRow(c.dock.monitors, (list) => patch({ dock: { monitors: list } })),
        row(t("settings.replacetb"), tg(c.dock.replace_taskbar, (v) => patch({ dock: { replace_taskbar: v } })), t("settings.replacetb.hint")),
        row(t("settings.autohide.dock"), tg(c.dock.auto_hide, (v) => patch({ dock: { auto_hide: v } })), t("settings.autohide.dock.hint")),
        row(t("settings.reserve"), tg(c.dock.reserve, (v) => patch({ dock: { reserve: v } })), t("settings.reserve.hint")),
        row(t("settings.magnify"), tg(c.dock.magnify, (v) => patch({ dock: { magnify: v } }))),
        row(t("settings.running"), tg(c.dock.show_running, (v) => patch({ dock: { show_running: v } }))),
        row(t("settings.pinned"), h("span", {})),
        pinned,
      );
    } else if (this.page === "modules") {
      const mods = allModules().filter((m) => !m.core);
      kids.push(
        section(t("settings.modules")),
        ...mods.map((m) =>
          row(
            `${label(m.name)}${m.user ? " ·" : ""}`,
            tg(!c.disabled_modules.includes(m.id), (on) => {
              const set = new Set(c.disabled_modules);
              if (on) set.delete(m.id);
              else set.add(m.id);
              void this.host.config.set({ disabled_modules: [...set] }).then(() => this.onModulesChanged());
            }),
          ),
        ),
        h("button", { class: "pill-btn wide", type: "button", onClick: () => void call("open_modules_dir") }, t("settings.openModules")),
      );
    } else {
      const e = emblem(64, { track: true });
      e.el.classList.add("on");
      const u = this.upd;
      const title =
        u.state === "busy" ? t("settings.upd.busy") : u.state === "latest" ? t("settings.upd.latest") : u.state === "new" ? `${t("settings.upd.new")} ${u.tag}` : u.state === "error" ? t("settings.upd.error") : u.state === "norepo" ? t("settings.upd.norepo") : t("settings.upd.check");
      const sub = `${t("settings.upd.running")} v${this.info?.version ?? ""}`;
      const card = h("button", { class: "sw-upd", type: "button", onClick: () => (u.state === "new" && u.url ? void call("open_url", { url: u.url }).catch(() => {}) : void this.checkUpdates()) }, h("span", { class: "sw-upd-ico" }, icon("download", 18)), h("span", { class: "sw-upd-t" }, h("b", {}, title), h("small", {}, sub)));
      kids.push(
        h("div", { class: "sw-brand" }, e.el, h("b", { class: "brand-name" }, "blannn"), h("small", {}, `${t("settings.version")} ${this.info?.version ?? ""}`)),
        section(t("settings.updates")),
        card,
        h("div", { class: "sw-paths" }, h("small", {}, `${t("settings.data")}: ${this.info?.dataDir ?? ""}`)),
        h("button", { class: "pill-btn danger wide", type: "button", onClick: () => void call("quit_app") }, t("settings.quit")),
        h("div", { class: "sw-made" }, t("settings.made")),
      );
    }
    this.body.replaceChildren(...kids);
  }
}
