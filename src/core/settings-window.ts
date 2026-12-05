import { call, on } from "./ipc";
import { h, icon, registerIcon, shortName } from "./dom";
import { emblem, type Orb } from "./emblem";
import { label, t } from "./i18n";
import { allModules } from "./registry";
import { REPO } from "./meta";
import { segmented, stepper, toggle, chips } from "../ui/controls";
import { reorderable } from "../ui/reorder";
import { placementOf, placementPatch } from "./placement";
import type { Host } from "./host";
import type { ModuleDef } from "./module";
import type { AppInfo, ConfigPatch, MonitorInfo } from "./types";

const L = (d: string) => `<g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</g>`;
registerIcon("s-general", L('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'));
registerIcon("s-appearance", L('<circle cx="12" cy="12" r="8"/><path d="M12 4v16"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" opacity="0.9"/>'));
registerIcon("s-island", L('<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><rect x="8.5" y="7" width="7" height="2.4" rx="1.2" fill="currentColor" stroke="none"/>'));
registerIcon("s-dock", L('<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M8 16h8"/>'));
registerIcon("s-modules", L('<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>'));
registerIcon("s-about", L('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="7.9" r="0.6" fill="currentColor"/>'));
registerIcon("download", '<path d="M12 4v10m0 0l-4-4m4 4l4-4M5 18.5h14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>');
registerIcon("grip", '<circle cx="9" cy="6.5" r="1.5"/><circle cx="15" cy="6.5" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="17.5" r="1.5"/><circle cx="15" cy="17.5" r="1.5"/>');
registerIcon("close", '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>');

const ACCENTS = ["#e8c5e5", "#9fd0ff", "#2383e2", "#9fe3c8", "#34a47a", "#ffbfa3", "#e5484d", "#ffe29a", "#8e8e93", "#1d2433"];

type PageId = "general" | "appearance" | "island" | "dock" | "modules" | "about";
const PAGES: Array<{ id: PageId; icon: string; key: string }> = [
  { id: "general", icon: "s-general", key: "settings.general" },
  { id: "appearance", icon: "s-appearance", key: "settings.appearance" },
  { id: "island", icon: "s-island", key: "settings.island" },
  { id: "dock", icon: "s-dock", key: "settings.dock" },
  { id: "modules", icon: "s-modules", key: "settings.modules" },
  { id: "about", icon: "s-about", key: "settings.about" },
];

/** "v0.3.1" → [0,3,1] para comparar versiones. */
const ver = (s: string): number[] => s.replace(/^v/i, "").split(/[.\-+]/).map((n) => parseInt(n, 10) || 0);
const newer = (a: string, b: string): boolean => {
  const x = ver(a);
  const y = ver(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

type Group = { title?: string; hint?: string; rows: HTMLElement[]; plain?: boolean };

/**
 * Ventana de Ajustes: una sola superficie con barra lateral (General, Apariencia, Isla, Barra, Módulos,
 * Acerca de) y el contenido en tarjetas agrupadas. Vive sobre la superposición del monitor principal; al
 * abrirla captura el ratón en toda la pantalla (clic fuera o Escape la cierra).
 */
export class SettingsWindow {
  private scrim = h("div", { class: "sw-scrim" });
  private nav = h("nav", { class: "sw-nav" });
  private ind = h("span", { class: "sw-ind" });
  private side = h("aside", { class: "sw-side" });
  private body = h("div", { class: "sw-body scroll" });
  private title = h("h1", { class: "sw-title" });
  private page: PageId = "general";
  private openNow = false;
  private info: AppInfo | null = null;
  private monitors: MonitorInfo[] = [];
  private upd: { state: "idle" | "busy" | "latest" | "new" | "error" | "norepo"; tag?: string; url?: string } = { state: "idle" };
  private offs: Array<() => void> = [];
  private closeTimer = 0;
  private orbs: Orb[] = [];
  private addEl: HTMLElement | null = null;
  private addRefresh: () => void = () => {};
  private pinnedEl = h("div", { class: "st-pinned" });
  private unsort: () => void = () => {};
  private frame = h("div", { class: "sw-frame" });
  private win = h("div", { class: "sw-win", role: "dialog" });
  private footVer = h("small", {});
  private enterTimer = 0;
  private lastKey = "";
  private placeMon = "";
  private leaveTimer = 0;

  constructor(
    private root: HTMLElement,
    private host: Host,
    private onModulesChanged: () => void,
  ) {
    root.classList.add("sw-root");
    const close = h("button", { class: "sw-close", type: "button", "aria-label": t("settings.close"), onClick: () => this.close() }, icon("close", 14));
    const pane = h("section", { class: "sw-pane" }, h("header", { class: "sw-bar" }, this.title, close), this.body);
    this.win.setAttribute("aria-label", t("settings.title"));
    this.win.append(this.side, pane);
    this.frame.append(h("div", { class: "sw-shadow" }), this.win);
    this.frame.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.scrim.append(this.frame);
    this.body.addEventListener("scroll", () => requestAnimationFrame(this.edges), { passive: true });
    this.scrim.addEventListener("pointerdown", () => this.close());
    root.append(this.scrim);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.openNow) this.close();
    });
    this.offs.push(
      this.host.config.subscribe(() => {
        if (this.openNow) this.renderKeep();
      }),
      () => this.disposeOrbs(),
    );
    void on("blannn:overlays-changed", () => void this.loadMonitors());
  }

  dispose(): void {
    this.offs.forEach((f) => f());
    this.unsort();
    clearTimeout(this.closeTimer);
    this.host.hub.remove("settings");
  }

  get isOpen(): boolean {
    return this.openNow;
  }

  /**
   * Prepara el estado inicial/final de la animación: la ventana se reduce (escala uniforme, sin deformar el
   * contenido) hasta que su franja superior mide lo mismo que la isla y se coloca sobre ella; el recorte
   * redondea esa franja con la forma de la isla. Al abrir viaja de ahí a su tamaño; al cerrar, de vuelta.
   */
  private morphToIsland(): void {
    // Sin transiciones mientras se mide y se fija el estado de partida (si no, el cambio se animaría solo).
    this.frame.style.transition = this.win.style.transition = "none";
    this.frame.style.removeProperty("--m");
    const f = this.frame.getBoundingClientRect();
    if (!f.width) {
      this.frame.style.transition = this.win.style.transition = "";
      return;
    }
    const el = document.getElementById("island");
    let r = el?.getBoundingClientRect();
    if (!r || r.width < 2) r = new DOMRect(f.left + f.width / 2 - 100, 0, 200, 38);
    const sc = Math.max(r.width / f.width, r.height / f.height, 0.02);
    const dx = r.left + r.width / 2 - (f.left + f.width / 2);
    const dy = r.top - f.top;
    const insetX = Math.max(0, (f.width - r.width / sc) / 2);
    const bottom = Math.max(0, f.height - r.height / sc);
    const rad = Math.min(r.height, r.width) / 2 / sc;
    this.frame.style.setProperty("--m", `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sc.toFixed(4)})`);
    this.win.style.setProperty("--from", `inset(0px ${insetX.toFixed(1)}px ${bottom.toFixed(1)}px ${insetX.toFixed(1)}px round ${rad.toFixed(1)}px)`);
    void this.frame.offsetWidth; // fija el estado de partida antes de reactivar las transiciones
    this.frame.style.transition = this.win.style.transition = "";
  }

  /** La isla cede su forma a la ventana mientras dura la animación (y la recupera al cerrar). */
  private carry(on: boolean): void {
    document.getElementById("island")?.classList.toggle("carry", on);
  }

  /** Reinicia la entrada escalonada del contenido (solo al abrir y al cambiar de página). */
  private enter(): void {
    this.body.classList.remove("enter");
    void this.body.offsetWidth;
    this.body.classList.add("enter");
    clearTimeout(this.enterTimer);
    this.enterTimer = window.setTimeout(() => this.body.classList.remove("enter"), 1200);
  }

  open(page?: PageId): void {
    if (page) this.page = page;
    clearTimeout(this.closeTimer);
    this.addEl = null;
    this.renderSide();
    this.renderKeep(true);
    void this.loadMonitors();
    if (!this.info) {
      void call<AppInfo>("app_info")
        .then((i) => {
          this.info = i;
          this.footVer.textContent = `v${i.version}`;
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
    // La ventana arranca recortada a la forma de la isla y se estira hasta su tamaño.
    this.morphToIsland();
    this.carry(true);
    this.enter();
    void this.win.offsetWidth;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        this.root.classList.add("open");
        this.placeInd(false);
      }),
    );
  }

  close(): void {
    if (!this.openNow) return;
    this.openNow = false;
    (document.activeElement as HTMLElement | null)?.blur?.();
    // Vuelve a la forma de la isla (que puede haberse movido desde que se abrió).
    this.morphToIsland();
    this.root.classList.remove("open");
    this.closeTimer = window.setTimeout(() => {
      this.root.classList.remove("show");
      this.host.hub.remove("settings");
      this.carry(false);
      this.disposeOrbs();
      this.body.replaceChildren();
      this.lastKey = "";
    }, 640);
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

  // ───────── barra lateral ─────────

  private disposeOrbs(): void {
    this.orbs.forEach((o) => o.dispose());
    this.orbs = [];
  }

  private renderSide(): void {
    this.disposeOrbs();
    const orb = emblem(28);
    this.orbs.push(orb);
    const items = PAGES.map((p, i) =>
      h(
        "button",
        { class: `sw-item${p.id === this.page ? " on" : ""}`, type: "button", "data-id": p.id, style: `--i:${i}`, onClick: () => this.go(p.id) },
        h("span", { class: "sw-ico" }, icon(p.icon, 19)),
        h("span", { class: "sw-lbl" }, t(p.key)),
      ),
    );
    this.nav.replaceChildren(this.ind, ...items);
    this.side.replaceChildren(
      h("div", { class: "sw-top" }, orb.el, h("b", {}, "blannn")),
      this.nav,
      h("div", { class: "sw-foot" }, this.footVer),
    );
    this.footVer.textContent = this.info ? `v${this.info.version}` : "";
    this.placeInd(false);
  }

  /** El indicador de la página activa se desliza con resorte entre las opciones. */
  private placeInd(animate: boolean): void {
    const on = this.nav.querySelector<HTMLElement>(".sw-item.on");
    if (!on || !on.offsetHeight) return;
    this.ind.style.transition = animate ? "" : "none";
    this.ind.style.height = `${on.offsetHeight}px`;
    this.ind.style.transform = `translateY(${on.offsetTop}px)`;
    if (!animate) requestAnimationFrame(() => (this.ind.style.transition = ""));
  }

  private go(id: PageId): void {
    if (id === this.page) return;
    const dir = PAGES.findIndex((p) => p.id === id) > PAGES.findIndex((p) => p.id === this.page) ? 1 : -1;
    this.body.style.setProperty("--dir", String(dir));
    this.page = id;
    this.nav.querySelectorAll<HTMLElement>(".sw-item").forEach((b) => b.classList.toggle("on", b.dataset.id === id));
    this.placeInd(true);
    // El contenido anterior se retira hacia un lado y entra el nuevo desde el lado contrario.
    clearTimeout(this.leaveTimer);
    this.body.classList.remove("enter");
    this.body.classList.add("leave");
    this.leaveTimer = window.setTimeout(() => {
      this.body.classList.remove("leave");
      this.body.scrollTop = 0;
      this.render(true);
      this.enter();
    }, 130);
  }

  /** Marca si hay contenido oculto arriba/abajo (sombras suaves en los bordes y línea bajo el título). */
  private edges = (): void => {
    const b = this.body;
    const top = b.scrollTop > 2;
    const end = b.scrollTop + b.clientHeight < b.scrollHeight - 2;
    b.classList.toggle("more-up", top);
    b.classList.toggle("more-down", end);
    b.parentElement?.classList.toggle("scrolled", top);
  };

  // ───────── contenido ─────────

  /** Repinta conservando el desplazamiento; no interrumpe a quien está escribiendo en el buscador. */
  private renderKeep(force = false): void {
    if (!force && this.addEl && this.addEl.contains(document.activeElement)) {
      this.paintPinned();
      return;
    }
    const top = this.body.scrollTop;
    this.render(force);
    this.body.scrollTop = top;
  }

  private row = (text: string, control: HTMLElement) => h("div", { class: "st-row" }, h("div", { class: "st-lbl" }, text), control);
  private seg = <T extends string>(opts: [T, string][], value: T, onChange: (v: T) => void) =>
    segmented<T>(opts.map(([value, label]) => ({ value, label })), value, onChange).el;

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

  /** Módulos en el orden efectivo de las pestañas (el guardado primero, el resto por defecto). */
  private orderedModules(): ModuleDef[] {
    const order = this.host.config.value.module_order;
    const rank = (d: ModuleDef) => {
      const i = order.indexOf(d.id);
      return i >= 0 ? i : 1000 + (d.order ?? 100);
    };
    return [...allModules()].sort((a, b) => rank(a) - rank(b));
  }

  private modulesGroup(): Group {
    const c = this.host.config.value;
    const mods = this.orderedModules();
    const list = h("div", { class: "md-list" });
    const rowFor = (m: ModuleDef) => {
      const on = m.core || !c.disabled_modules.includes(m.id);
      const tg = toggle(
        on,
        (v) => {
          const set = new Set(this.host.config.value.disabled_modules);
          if (v) set.delete(m.id);
          else set.add(m.id);
          void this.host.config.set({ disabled_modules: [...set] }).then(() => this.onModulesChanged());
        },
        !!m.core,
      );
      return h(
        "div",
        { class: `md-row${on ? "" : " off"}`, "data-id": m.id },
        h("span", { class: "md-grip", title: t("settings.sec.order") }, icon("grip", 16)),
        h("span", { class: "md-ico" }, icon(m.icon, 17)),
        h("span", { class: "md-name" }, label(m.name), m.user ? h("small", {}, "·") : null),
        tg.el,
      );
    };
    const rows = new Map<string, HTMLElement>();
    for (const m of mods) rows.set(m.id, rowFor(m));
    list.replaceChildren(...mods.map((m) => rows.get(m.id)!));
    this.unsort();
    this.unsort = reorderable({
      container: list,
      axis: "y",
      handle: ".md-grip",
      threshold: 4,
      items: () => [...list.children] as HTMLElement[],
      onMove: (from, to) => {
        const ids = mods.map((m) => m.id);
        const [m] = ids.splice(from, 1);
        ids.splice(to, 0, m);
        mods.splice(0, mods.length, ...ids.map((id) => mods.find((x) => x.id === id)!));
        list.replaceChildren(...mods.map((x) => rows.get(x.id)!));
        this.patch({ module_order: ids });
      },
    });
    const reset = h("button", { class: "text-btn", type: "button", onClick: () => this.patch({ module_order: [] }) }, t("settings.order.reset"));
    return { title: t("settings.sec.order"), rows: [list, h("div", { class: "md-foot" }, reset)] };
  }

  private render(force = false): void {
    const c = this.host.config.value;
    // Sin cambios no se toca el DOM: así no se repiten animaciones ni se pierde el foco.
    const key = JSON.stringify([this.page, c, this.placeMon, this.monitors.map((m) => m.id), this.upd.state, this.info?.version]);
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    const { row, seg, patch } = this;
    const tg = (v: boolean, f: (v: boolean) => void) => toggle(v, f).el;
    const pg = PAGES.find((p) => p.id === this.page)!;
    const groups: Group[] = [];
    let intro: HTMLElement | null = null;
    this.title.textContent = t(pg.key);

    if (this.page === "general") {
      groups.push(
        { rows: [
          row(t("settings.language"), seg([["auto", t("settings.lang.auto")], ["es", "ES"], ["en", "EN"]], c.language, (v) => patch({ language: v }))),
          row(t("settings.timefmt"), seg([["12", "12 h"], ["24", "24 h"]], c.time_format, (v) => patch({ time_format: v }))),
          row(t("settings.autostart"), tg(c.autostart, (v) => patch({ autostart: v }))),
        ] },
        { title: t("settings.behavior"), rows: [
          row(t("settings.hover"), tg(c.hover_expand, (v) => patch({ hover_expand: v }))),
          row(t("settings.fullscreen"), tg(c.hide_on_fullscreen, (v) => patch({ hide_on_fullscreen: v }))),
          row(t("settings.reduce"), tg(c.reduce_motion, (v) => patch({ reduce_motion: v }))),
        ] },
      );
    } else if (this.page === "appearance") {
      const swatches = h("div", { class: "swatches" });
      for (const hex of ACCENTS) {
        swatches.append(h("button", { class: `swatch${c.accent.toLowerCase() === hex ? " on" : ""}`, type: "button", style: `--c:${hex}`, "aria-label": hex, onClick: () => patch({ accent: hex }) }));
      }
      const custom = h("input", { class: "color-in", type: "color", value: c.accent, "aria-label": t("settings.accent") });
      custom.addEventListener("change", () => patch({ accent: (custom as HTMLInputElement).value }));
      swatches.append(custom);
      groups.push({ rows: [
        row(t("settings.theme"), seg([["auto", t("settings.theme.auto")], ["light", t("settings.theme.light")], ["dark", t("settings.theme.dark")]], c.theme, (v) => patch({ theme: v }))),
        row(t("settings.accent"), swatches),
      ] });
    } else if (this.page === "island") {
      const multi = this.monitors.length > 1;
      const sync = c.island.sync_monitors;
      if (!this.monitors.some((m) => m.id === this.placeMon)) this.placeMon = this.monitors.find((m) => m.id === this.host.info.monitor)?.id ?? this.monitors[0]?.id ?? this.host.info.monitor;
      const mon = sync ? this.host.info.monitor : this.placeMon;
      const pl = placementOf(c, mon);
      const setPl = (p: Partial<typeof pl>) => patch(placementPatch(this.host.config.value, mon, p));
      const presence: HTMLElement[] = [row(t("settings.enabled"), tg(c.island.enabled, (v) => patch({ island: { enabled: v } })))];
      if (multi) {
        presence.push(this.monitorRow(c.island.monitors, (list) => patch({ island: { monitors: list } })));
        presence.push(row(t("settings.sync"), tg(sync, (v) => patch({ island: { sync_monitors: v } }))));
      }
      const place: HTMLElement[] = [];
      if (multi && !sync) place.push(row(t("settings.posfor"), seg(this.monitors.map((m) => [m.id, m.label] as [string, string]), this.placeMon, (v) => { this.placeMon = v; this.renderKeep(true); })));
      place.push(row(t("settings.ipos"), seg([["top", t("settings.ipos.top")], ["left", t("settings.ipos.left")], ["right", t("settings.ipos.right")]], pl.edge, (v) => setPl({ edge: v }))));
      if (pl.edge === "top") {
        place.push(row(t("settings.align"), seg([["left", t("settings.align.left")], ["center", t("settings.align.center")], ["right", t("settings.align.right")]], pl.align, (v) => setPl({ align: v }))));
        place.push(row(t("settings.offset"), stepper({ value: pl.offset_x, min: -800, max: 800, step: 20, fmt: (v) => `${v} px`, onChange: (v) => setPl({ offset_x: v }) })));
        if (!c.island.notch) place.push(row(t("settings.margin"), stepper({ value: c.top_margin, min: 0, max: 40, step: 2, fmt: (v) => `${v} px`, onChange: (v) => patch({ top_margin: v }) })));
      }
      groups.push(
        { rows: presence },
        { title: t("settings.sec.position"), rows: place },
        { title: t("settings.sec.interaction"), rows: [
          row(t("settings.notch"), tg(c.island.notch, (v) => patch({ island: { notch: v } }))),
          row(t("settings.autohide.island"), tg(c.island.auto_hide, (v) => patch({ island: { auto_hide: v } }))),
          row(t("settings.clickthrough"), tg(c.island.click_through, (v) => patch({ island: { click_through: v } }))),
          row(t("settings.delay"), stepper({ value: c.island.expand_delay_ms, min: 0, max: 1500, step: 50, fmt: (v) => `${v} ms`, onChange: (v) => patch({ island: { expand_delay_ms: v } }) })),
        ] },
      );
    } else if (this.page === "dock") {
      this.addEl ??= this.addControls();
      this.paintPinned();
      const presence: HTMLElement[] = [row(t("settings.enabled"), tg(c.dock.enabled, (v) => patch({ dock: { enabled: v } })))];
      if (this.monitors.length > 1) presence.push(this.monitorRow(c.dock.monitors, (list) => patch({ dock: { monitors: list } })));
      presence.push(
        row(t("settings.replacetb"), tg(c.dock.replace_taskbar, (v) => patch({ dock: { replace_taskbar: v } }))),
        row(t("settings.autohide.dock"), tg(c.dock.auto_hide, (v) => patch({ dock: { auto_hide: v } }))),
        row(t("settings.reserve"), tg(c.dock.reserve, (v) => patch({ dock: { reserve: v } }))),
      );
      groups.push(
        { rows: presence },
        { title: t("settings.sec.icons"), rows: [
          row(t("settings.magnify"), tg(c.dock.magnify, (v) => patch({ dock: { magnify: v } }))),
          row(t("settings.running"), tg(c.dock.show_running, (v) => patch({ dock: { show_running: v } }))),
        ] },
        { title: t("settings.pinned"), rows: [this.addEl, this.pinnedEl], plain: true },
      );
    } else if (this.page === "modules") {
      groups.push(this.modulesGroup());
      groups.push({ rows: [h("button", { class: "text-btn", type: "button", onClick: () => void call("open_modules_dir") }, t("settings.openModules"))], plain: true });
    } else {
      this.disposeOrbs();
      const e = emblem(64, { track: true });
      this.orbs.push(e);
      const u = this.upd;
      const title =
        u.state === "busy" ? t("settings.upd.busy") : u.state === "latest" ? t("settings.upd.latest") : u.state === "new" ? `${t("settings.upd.new")} ${u.tag}` : u.state === "error" ? t("settings.upd.error") : u.state === "norepo" ? t("settings.upd.norepo") : t("settings.upd.check");
      const card = h("button", { class: `sw-upd${u.state === "busy" ? " busy" : ""}${u.state === "new" ? " new" : ""}`, type: "button", onClick: () => (u.state === "new" && u.url ? void call("open_url", { url: u.url }).catch(() => {}) : void this.checkUpdates()) }, h("span", {}, title), h("span", { class: "sw-upd-ico" }, icon("download", 16)));
      intro = h("div", { class: "sw-brand" }, e.el, h("div", {}, h("b", { class: "brand-name" }, "blannn"), h("small", {}, `${t("settings.version")} ${this.info?.version ?? ""}  ·  ${t("settings.made")}`)));
      groups.push(
        { rows: [card], plain: true },
        { rows: [h("div", { class: "sw-paths" }, this.info?.dataDir ?? "")], plain: true },
        { rows: [h("button", { class: "text-btn danger", type: "button", onClick: () => void call("quit_app") }, t("settings.quit"))], plain: true },
      );
    }

    this.body.replaceChildren(
      ...(intro ? [intro] : []),
      ...groups.map((g, gi) =>
        h("section", { class: "sw-group", style: `--i:${gi}` },
          g.title ? h("h2", { class: "sw-h2" }, g.title) : null,
          h("div", { class: g.plain ? "sw-plain" : "sw-card" }, ...g.rows),
          g.hint ? h("p", { class: "sw-hint" }, g.hint) : null),
      ),
    );
    requestAnimationFrame(this.edges);
  }

  // ───────── fijadas en la barra ─────────

  private paintPinned(): void {
    const cur = this.host.config.value.dock.pinned;
    this.pinnedEl.replaceChildren(
      ...(cur.length
        ? cur.map((p, i) =>
            h("div", { class: "st-pin" }, h("span", {}, p.name || shortName(p.path)), h("button", { type: "button", "aria-label": t("dock.unpin"), onClick: () => this.patch({ dock: { pinned: this.host.config.value.dock.pinned.filter((_, j) => j !== i) } }) }, icon("close", 12))),
          )
        : [h("div", { class: "st-none" }, t("settings.pinned.none"))]),
    );
    this.addRefresh();
  }

  /** Añadir a la barra: se escribe el nombre del programa (o un sitio web) y se elige de la lista. */
  private addControls(): HTMLElement {
    const pinned = () => this.host.config.value.dock.pinned;
    const pin = (name: string, path: string) => {
      if (pinned().some((x) => x.path.toLowerCase() === path.toLowerCase())) return;
      this.patch({ dock: { pinned: [...pinned(), { name, path, args: "" }] } });
    };
    const add = (path: string) => {
      const p = path.trim().replace(/^"|"$/g, "");
      if (p) pin(shortName(p), p);
    };
    type Hit = { name: string; sub: string; path: string; web?: boolean };
    const input = h("input", { class: "st-input wide", type: "text", placeholder: t("settings.addsearch"), maxlength: "300", spellcheck: "false", autocomplete: "off" }) as HTMLInputElement;
    const results = h("div", { class: "st-results" });
    let hits: Hit[] = [];
    let sel = 0;
    let seq = 0;
    const paint = () => {
      results.replaceChildren(
        ...hits.map((r, i) => {
          const row = h("button", { class: "st-hit" + (i === sel ? " on" : ""), type: "button" },
            h("span", { class: "st-hit-ico" }, r.web ? "↗" : r.name.slice(0, 1).toUpperCase()),
            h("span", { class: "st-hit-t" }, h("b", {}, r.name), h("small", {}, r.sub)),
            h("span", { class: "st-hit-add" }, t("settings.add")));
          row.addEventListener("click", () => pin(r.name, r.path));
          row.addEventListener("pointermove", () => {
            if (sel !== i) {
              sel = i;
              [...results.children].forEach((c, k) => c.classList.toggle("on", k === i));
            }
          });
          return row;
        }),
      );
    };
    const extra = (q: string): Hit[] => {
      const out: Hit[] = [];
      if (/^[a-z]:[\\/]/i.test(q)) out.push({ name: shortName(q), sub: q, path: q });
      const site = /^https?:\/\//i.test(q) ? q : /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(q) ? `https://${q}` : "";
      if (site) {
        let host = site;
        try {
          host = new URL(site).hostname.replace(/^www\./, "");
        } catch {
          /* se deja la URL tal cual */
        }
        out.push({ name: host, sub: t("settings.website"), path: site, web: true });
      }
      return out;
    };
    const search = async () => {
      const q = input.value.trim();
      const mine = ++seq;
      if (!q) {
        hits = [];
        paint();
        return;
      }
      let apps: Hit[] = [];
      try {
        const r = await call<{ name: string; path: string; lnk: string }[]>("launcher_search", { query: q });
        apps = r.map((e) => ({ name: e.name, sub: t("settings.installed"), path: e.path }));
      } catch {
        /* sin backend */
      }
      if (mine !== seq) return;
      const have = new Set(pinned().map((p) => p.path.toLowerCase()));
      hits = [...apps.filter((a) => !have.has(a.path.toLowerCase())), ...extra(q)].filter((h) => !have.has(h.path.toLowerCase()));
      sel = 0;
      paint();
    };
    input.addEventListener("input", () => void search());
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (hits.length) {
          sel = (sel + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
          [...results.children].forEach((c, k) => c.classList.toggle("on", k === sel));
        }
      } else if (e.key === "Enter" && hits[sel]) {
        e.stopPropagation();
        pin(hits[sel].name, hits[sel].path);
      }
    });
    // Anclado rápido: las apps abiertas ahora, a un clic (sin buscar rutas).
    const open = h("div", { class: "st-chips" });
    const quick = h("div", { class: "st-quick-t" }, t("settings.openapps"));
    const fillOpen = (apps: { exe: string; name: string }[]) => {
      const have = new Set(pinned().map((p) => p.path.toLowerCase()));
      const list = apps.filter((x) => !have.has(x.exe.toLowerCase())).slice(0, 12);
      open.replaceChildren(...list.map((a) => h("button", { class: "st-chip", type: "button", onClick: () => add(a.exe) }, "+ " + a.name)));
      quick.style.display = open.style.display = list.length ? "" : "none";
    };
    let running: { exe: string; name: string }[] = [];
    void call<{ exe: string; name: string }[]>("apps_running").then((a) => {
      running = a;
      fillOpen(a);
    }).catch(() => fillOpen([]));
    // Tras anclar, la lista de resultados y las apps abiertas se actualizan sin recrear el campo (conserva el foco).
    this.addRefresh = () => {
      fillOpen(running);
      if (input.value.trim()) void search();
    };
    return h("div", { class: "st-quick" }, h("div", { class: "st-add" }, icon("search", 15), input), results, quick, open);
  }
}
