import { Home, HOME_W } from "./home";
import { call } from "./ipc";
import { h, icon } from "./dom";
import { label, t } from "./i18n";
import type { Host } from "./host";
import type { Rect } from "./regions";
import { AutoHide } from "./autohide";
import { reorderable } from "../ui/reorder";
import { placementOf, placementPatch } from "./placement";
import type { IslandApi, ModuleDef, ModuleInstance, ModuleContext } from "./module";

// Tamaños lógicos (px).
const EXP = { w: 456, h: 236 };
const COMPACT_H = 38;
const DEFAULT_CW = HOME_W;
const EDGE = 28; // separación al borde cuando se alinea a izquierda/derecha
const SIDE = { w: 50, h: 140 }; // píldora vertical cuando vive en un costado
const SIDE_GAP = 12; // margen mínimo arriba/abajo en un costado
type Edge = "top" | "left" | "right";
const SPRING_MS = 700;
const COLLAPSE_DELAY = 380;

interface Entry {
  def: ModuleDef;
  inst: ModuleInstance;
  tab: HTMLButtonElement;
  panel: HTMLElement;
}

/**
 * La isla superior: un "notch" pegado al borde de la pantalla.
 * - En reposo es una píldora con la información más importante.
 * - Al dejar el cursor encima un momento (o al hacer clic) se expande con un resorte.
 * - La ventana nunca cambia de tamaño: todo ocurre con CSS dentro de la ventana
 *   a pantalla completa, y las zonas interactivas se declaran con `RegionHub`.
 */
export class Island implements IslandApi {
  expanded = false;
  private pinned = false;
  private holds = 0;
  private hovering = false;
  /** Tras cerrarse, no vuelve a abrirse hasta que el cursor salga de la zona. */
  private needLeave = false;
  private activeId = "";
  private compactId = "";
  private cw = DEFAULT_CW;
  private entries: Entry[] = [];
  private timers = { expand: 0, collapse: 0, peek: 0, shrink: 0 };
  private noExpandUntil = 0;
  private offs: Array<() => void> = [];
  private orderKey = "";

  private home: Home;
  private ah: AutoHide;
  /** Mientras se arrastra: borde y posición provisionales (se guardan al soltar). */
  private drag: { edge: Edge; pos: number; off: number } | null = null;
  private compactView = h("div", { class: "compact-view" });
  private tabsEl = h("div", { class: "tabs" });
  private tabInd = h("div", { class: "tab-ind" });
  private pinBtn = h("button", { class: "pin", type: "button", onClick: () => this.togglePin() }, icon("pin", 16));
  private panelsEl = h("div", { class: "panels" });
  private expandedView = h(
    "div",
    { class: "expanded-view" },
    h("div", { class: "tabbar" }, h("div", { class: "tabs-wrap" }, this.tabInd, this.tabsEl), this.pinBtn),
    this.panelsEl,
  );

  constructor(
    private root: HTMLElement,
    private host: Host,
    private makeCtx: (island: IslandApi) => ModuleContext,
    private defsProvider: () => ModuleDef[],
  ) {
    root.classList.add("island", "compact");
    this.ah = new AutoHide(
      host,
      "island",
      ["island", "island-open", "edge-island"],
      () => this.host.config.value.island.auto_hide,
      () => this.rect(false),
      () => {
        const r = this.rect(false);
        const e = this.edge();
        const { info } = this.host;
        if (e === "left") return { x: 0, y: r.y - 60, w: 5, h: r.h + 120 };
        if (e === "right") return { x: info.width - 5, y: r.y - 60, w: 5, h: r.h + 120 };
        return { x: r.x - 70, y: 0, w: r.w + 140, h: 5 };
      },
      () => this.expanded || this.pinned || this.holds > 0,
      (away) => {
        this.root.classList.toggle("away", away);
        this.syncRegions();
      },
    );
    this.bindDrag();
    this.home = new Home(host);
    this.compactId = "home";
    this.compactView.append(this.home.el);
    root.append(h("div", { class: "island-clip" }, this.compactView, this.expandedView));
    root.style.setProperty("--ew", `${EXP.w}px`);
    root.style.setProperty("--eh", `${EXP.h}px`);
    root.style.setProperty("--ch", `${COMPACT_H}px`);
    this.bindEvents();
    this.bindTabSort();
    this.orderKey = host.config.value.module_order.join(",");
    // Si el orden cambia desde Ajustes, las pestañas se reordenan solas.
    this.offs.push(
      host.config.subscribe((c) => {
        const key = c.module_order.join(",");
        if (key === this.orderKey) return;
        this.orderKey = key;
        this.resort();
      }),
    );
    this.layout();
  }

  // ───────── geometría ─────────

  /** Ubicación configurada para el monitor de esta ventana. */
  private pl() {
    return placementOf(this.host.config.value, this.host.info.monitor);
  }

  /** Borde donde está ahora (el provisional mientras se arrastra). */
  edge(): Edge {
    return this.drag?.edge ?? this.pl().edge;
  }

  /** Rectángulo (px lógicos de la ventana) de la isla en estado compacto o expandido. */
  private rect(expanded: boolean): Rect {
    const e = this.edge();
    const { info, config } = this.host;
    const cfg = config.value.island;
    if (e !== "top") {
      const w = expanded ? EXP.w : SIDE.w;
      const h = expanded ? EXP.h : SIDE.h;
      const pos = this.drag?.pos ?? this.pl().side_pos;
      // La compacta se centra en `pos`; la expandida crece alrededor de ese mismo centro sin salirse de la pantalla.
      const cy = pos * info.height;
      const max = Math.max(SIDE_GAP, info.height - h - SIDE_GAP);
      const y = Math.min(max, Math.max(SIDE_GAP, cy - h / 2));
      const x = e === "left" ? info.insets[0] : info.width - info.insets[2] - w;
      return { x, y, w, h };
    }
    const w = expanded ? EXP.w : this.cw;
    const h = expanded ? EXP.h : COMPACT_H;
    const top = cfg.notch ? 0 : config.value.top_margin;
    const pl = this.pl();
    const off = this.drag?.off ?? pl.offset_x;
    let x: number;
    if (this.drag || pl.align === "center") x = info.width / 2 + off - w / 2;
    else if (pl.align === "left") x = info.insets[0] + EDGE + pl.offset_x;
    else x = info.width - info.insets[2] - EDGE - w + pl.offset_x;
    return { x, y: top, w, h };
  }

  /** Aplica posición y estilo según la configuración (borde, alineación, margen, desplazamiento). */
  layout(): void {
    const r = this.root;
    const e = this.edge();
    r.dataset.edge = e;
    r.classList.toggle("attached", e === "top" && (this.host.config.value.island.notch || this.host.config.value.top_margin === 0));
    this.home.tick();
    this.sizes();
    this.place();
    this.ah.refresh();
    this.syncRegions();
  }

  /** Tamaño compacto según el borde (horizontal arriba, vertical en un costado). */
  private sizes(): void {
    const side = this.edge() !== "top";
    this.root.style.setProperty("--cw", `${side ? SIDE.w : this.cw}px`);
    this.root.style.setProperty("--ch", `${side ? SIDE.h : COMPACT_H}px`);
  }

  /** Coloca la isla (`left`/`right`/`top`) para el estado actual; se anima con CSS. */
  private place(): void {
    const { info, config } = this.host;
    const cfg = config.value.island;
    const r = this.root;
    const e = this.edge();
    r.style.left = r.style.right = r.style.transform = "";
    if (e !== "top") {
      const rc = this.rect(this.expanded);
      r.style.top = `${rc.y}px`;
      if (e === "left") r.style.left = `${info.insets[0]}px`;
      else r.style.right = `${info.insets[2]}px`;
      return;
    }
    const top = cfg.notch ? 0 : config.value.top_margin;
    r.style.top = `${top}px`;
    const pl = this.pl();
    if (this.drag || pl.align === "center") {
      r.style.left = "50%";
      r.style.transform = `translateX(calc(-50% + ${this.drag?.off ?? pl.offset_x}px))`;
    } else if (pl.align === "left") r.style.left = `${info.insets[0] + EDGE + pl.offset_x}px`;
    else r.style.right = `${info.insets[2] + EDGE - pl.offset_x}px`;
    r.dataset.align = pl.align;
  }

  /** Declara a Rust dónde captura el ratón la isla y dónde solo "avisa". */
  private syncRegions(): void {
    const { hub, config } = this.host;
    const cfg = config.value;
    this.ah.refresh();
    if (this.ah.away) {
      hub.remove("island");
      hub.remove("island-open");
      return;
    }
    if (this.expanded) {
      hub.remove("island");
      hub.set("island-open", this.rect(true), true);
    } else {
      hub.remove("island-open");
      // En un costado la isla es sólida en reposo: así se puede arrastrar manteniendo el clic.
      const trigger = cfg.island.click_through && cfg.hover_expand && this.edge() === "top";
      hub.set("island", this.rect(false), !trigger);
    }
  }

  // ───────── construcción ─────────

  async start(): Promise<void> {
    void this.ah.start();
    await this.build();
    this.layout();
    await call("island_ready");
  }

  reload(): void {
    void this.build();
  }

  rebuildAll(): void {
    for (const e of this.entries) this.destroy(e);
    this.entries = [];
    void this.build();
  }

  /** Orden de una pestaña: primero las que el usuario colocó, después el resto por su orden por defecto. */
  private rank = (d: ModuleDef): number => {
    const i = this.host.config.value.module_order.indexOf(d.id);
    return i >= 0 ? i : 1000 + (d.order ?? 100);
  };

  private async build(): Promise<void> {
    const wanted = this.defsProvider().filter((d) => d.core || !this.host.config.value.disabled_modules.includes(d.id));
    wanted.sort((a, b) => this.rank(a) - this.rank(b));
    for (const e of this.entries.filter((e) => !wanted.some((d) => d.id === e.def.id))) this.destroy(e);
    this.entries = this.entries.filter((e) => wanted.some((d) => d.id === e.def.id));

    for (const def of wanted) {
      if (this.entries.some((e) => e.def.id === def.id)) continue;
      try {
        // Un módulo que se cuelgue no debe dejar la isla sin construir.
        const inst = await Promise.race([
          Promise.resolve(def.create(this.makeCtx(this))),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("tardó más de 5 s en iniciar")), 5000)),
        ]);
        const tab = h("button", { class: "tab", type: "button", title: label(def.name), onClick: () => this.show(def.id) }, icon(def.icon, 18));
        const panel = h("section", { class: "panel", "data-mod": def.id }, inst.panel);
        this.entries.push({ def, inst, tab, panel });
      } catch (err) {
        console.error(`[blannn] el módulo "${def.id}" falló al iniciar`, err);
      }
    }
    this.entries.sort((a, b) => this.rank(a.def) - this.rank(b.def));
    this.tabsEl.replaceChildren(...this.entries.map((e) => e.tab));
    this.panelsEl.replaceChildren(...this.entries.map((e) => e.panel));
    if (!this.entries.some((e) => e.def.id === this.activeId)) this.activeId = this.entries[0]?.def.id ?? "";
    this.paintActive(false);
    this.refresh();
  }

  private destroy(e: Entry): void {
    try {
      e.inst.onHide?.();
      e.inst.dispose?.();
    } catch (err) {
      console.error(err);
    }
  }

  dispose(): void {
    for (const e of this.entries) this.destroy(e);
    this.entries = [];
    this.offs.forEach((f) => f());
    this.home.dispose();
    for (const k of Object.values(this.timers)) clearTimeout(k);
    this.ah.dispose();
    this.host.hub.remove("island");
    this.host.hub.remove("island-open");
    if (this.holds > 0) this.host.hub.capture(false);
  }

  /** Reaplica el orden guardado a las pestañas ya creadas. */
  private resort(): void {
    this.entries.sort((a, b) => this.rank(a.def) - this.rank(b.def));
    this.tabsEl.replaceChildren(...this.entries.map((e) => e.tab));
    this.panelsEl.replaceChildren(...this.entries.map((e) => e.panel));
    this.paintActive(false);
  }

  /** Arrastrar una pestaña para cambiarla de sitio; el orden se guarda al soltar. */
  private bindTabSort(): void {
    const off = reorderable({
      container: this.tabsEl,
      axis: "x",
      items: () => this.entries.map((e) => e.tab),
      onActive: (on) => {
        this.hold(on);
        this.tabInd.classList.toggle("hide", on);
        if (!on) this.paintActive(false);
      },
      onMove: (from, to) => {
        const [m] = this.entries.splice(from, 1);
        this.entries.splice(to, 0, m);
        this.tabsEl.replaceChildren(...this.entries.map((e) => e.tab));
        this.panelsEl.replaceChildren(...this.entries.map((e) => e.panel));
        // Se guarda el orden completo: los módulos desactivados conservan su sitio relativo al final.
        const shown = this.entries.map((e) => e.def.id);
        const rest = this.host.config.value.module_order.filter((id) => !shown.includes(id));
        this.orderKey = [...shown, ...rest].join(",");
        void this.host.config.set({ module_order: [...shown, ...rest] }).catch((err) => console.error("[blannn] orden:", err));
      },
    });
    this.offs.push(off);
  }

  // ───────── vista compacta ─────────

  refresh(): void {
    let best: Entry | undefined;
    let bestP = 0;
    for (const e of this.entries) {
      const p = e.inst.priority();
      if (p > bestP && e.inst.compact) {
        best = e;
        bestP = p;
      }
    }
    // En un costado solo cabe la vista vertical de reposo.
    if (this.edge() !== "top") best = undefined;
    const id = best?.def.id ?? "home";
    if (id !== this.compactId) {
      this.compactId = id;
      this.compactView.replaceChildren(best?.inst.compact ?? this.home.el);
      this.compactView.classList.remove("swap");
      void this.compactView.offsetWidth; // reinicia la animación
      this.compactView.classList.add("swap");
    }
    this.cw = best ? Math.min(240, Math.max(80, best.inst.compactWidth ?? 120)) : HOME_W;
    this.sizes();
    if (!this.expanded) this.syncRegions();
  }

  // ───────── pestañas ─────────

  show(id: string): void {
    if (this.activeId === id) return;
    const prev = this.entries.find((e) => e.def.id === this.activeId);
    if (this.expanded) prev?.inst.onHide?.();
    this.activeId = id;
    this.paintActive(true);
    if (this.expanded) this.entries.find((e) => e.def.id === id)?.inst.onShow?.();
  }

  private paintActive(animate: boolean): void {
    const idx = this.entries.findIndex((e) => e.def.id === this.activeId);
    this.entries.forEach((e, i) => {
      const on = i === idx;
      e.tab.classList.toggle("on", on);
      e.panel.classList.toggle("active", on);
      e.panel.classList.toggle("before", i < idx);
      e.panel.classList.toggle("after", i > idx);
      e.panel.toggleAttribute("inert", !on);
    });
    const tab = this.entries[idx]?.tab;
    if (tab) {
      this.tabInd.style.transition = animate ? "" : "none";
      this.tabInd.style.width = `${tab.offsetWidth || 40}px`;
      this.tabInd.style.transform = `translateX(${tab.offsetLeft}px)`;
      if (!animate) requestAnimationFrame(() => (this.tabInd.style.transition = ""));
    }
  }

  // ───────── expandir / colapsar ─────────

  private clearTimers(): void {
    clearTimeout(this.timers.expand);
    clearTimeout(this.timers.collapse);
  }

  expand(): void {
    this.clearTimers();
    if (this.expanded) return;
    this.expanded = true;
    // Primero se declara la zona sólida (Rust empieza a capturar el ratón) y luego se anima.
    this.syncRegions();
    this.root.classList.add("expanded");
    this.root.classList.remove("compact");
    this.place();
    requestAnimationFrame(() => this.paintActive(false));
    this.entries.find((e) => e.def.id === this.activeId)?.inst.onShow?.();
  }

  collapse(): void {
    this.clearTimers();
    clearTimeout(this.timers.peek);
    if (!this.expanded) return;
    this.expanded = false;
    this.pinned = false;
    this.pinBtn.classList.remove("on");
    this.needLeave = true;
    this.root.classList.remove("expanded");
    this.root.classList.add("compact");
    this.place();
    this.entries.find((e) => e.def.id === this.activeId)?.inst.onHide?.();
    this.syncRegions();
  }

  private maybeCollapseSoon(delay = COLLAPSE_DELAY): void {
    clearTimeout(this.timers.collapse);
    this.timers.collapse = window.setTimeout(() => {
      if (!this.hovering && !this.pinned && this.holds === 0) this.collapse();
    }, delay);
  }

  private togglePin(): void {
    this.pinned = !this.pinned;
    this.pinBtn.classList.toggle("on", this.pinned);
    if (!this.pinned && !this.hovering) this.maybeCollapseSoon();
  }

  // ───────── API pública para módulos ─────────

  peek(id: string, ms = 5000): void {
    if (this.expanded || !this.entries.some((e) => e.def.id === id)) return;
    this.show(id);
    this.expand();
    clearTimeout(this.timers.peek);
    this.timers.peek = window.setTimeout(() => this.maybeCollapseSoon(0), ms);
  }

  open(id: string, pin = false): void {
    if (this.entries.some((e) => e.def.id === id)) this.show(id);
    if (pin) {
      this.pinned = true;
      this.pinBtn.classList.add("on");
    }
    this.expand();
  }

  hold(on: boolean): void {
    const before = this.holds;
    this.holds = Math.max(0, this.holds + (on ? 1 : -1));
    // Mientras se arrastra algo, la ventana conserva el ratón aunque el cursor salga de la zona.
    if (before === 0 && this.holds > 0) this.host.hub.capture(true);
    if (before > 0 && this.holds === 0) {
      this.host.hub.capture(false);
      if (!this.hovering && !this.pinned) this.maybeCollapseSoon();
    }
  }

  setTint(rgb: string | null): void {
    if (rgb) this.root.style.setProperty("--tint", rgb);
    else this.root.style.removeProperty("--tint");
  }

  // ───────── arrastrar ─────────

  /**
   * Mantener el clic y mover: la isla sigue al cursor. Se pega al borde más cercano (arriba, izquierda
   * o derecha) y en un costado se desliza arriba/abajo. Al soltar se guarda. Con la isla abierta se
   * arrastra desde la barra de pestañas.
   */
  private bindDrag(): void {
    const root = this.root;
    root.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest("button, input, select, a, .scroll, .tide, .slider")) return;
      if (this.expanded && !target.closest(".tabbar")) return;
      const sx = e.clientX;
      const sy = e.clientY;
      const id = e.pointerId;
      let moving = false;
      const move = (ev: PointerEvent) => {
        if (!moving) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
          moving = true;
          this.beginDrag(id);
        }
        this.dragTo(ev.clientX, ev.clientY);
      };
      const end = () => {
        root.removeEventListener("pointermove", move);
        root.removeEventListener("pointerup", end);
        root.removeEventListener("pointercancel", end);
        if (moving) void this.endDrag(id);
      };
      root.addEventListener("pointermove", move);
      root.addEventListener("pointerup", end);
      root.addEventListener("pointercancel", end);
    });
  }

  private beginDrag(pointerId: number): void {
    const cfg = this.pl();
    this.clearTimers();
    this.pinned = false;
    this.pinBtn.classList.remove("on");
    if (this.expanded) this.collapse();
    this.drag = { edge: cfg.edge, pos: cfg.side_pos, off: cfg.offset_x };
    this.noExpandUntil = performance.now() + 60_000;
    this.root.classList.add("dragging");
    try {
      this.root.setPointerCapture(pointerId);
    } catch {
      /* el puntero ya terminó */
    }
    this.host.hub.capture(true);
  }

  private dragTo(x: number, y: number): void {
    const d = this.drag;
    if (!d) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    // Borde más cercano (arriba con un pequeño sesgo para que los costados ganen cerca de las esquinas).
    const dt = y + 24;
    const dl = x;
    const dr = W - x;
    const edge: Edge = dt <= dl && dt <= dr ? "top" : dl <= dr ? "left" : "right";
    const changed = edge !== d.edge;
    d.edge = edge;
    d.pos = Math.min(0.97, Math.max(0.03, y / H));
    d.off = Math.round(x - W / 2);
    if (changed) {
      this.refresh();
    }
    this.layout();
  }

  private async endDrag(pointerId: number): Promise<void> {
    const d = this.drag;
    if (!d) return;
    try {
      this.root.releasePointerCapture(pointerId);
    } catch {
      /* ya liberado */
    }
    this.root.classList.remove("dragging");
    this.noExpandUntil = performance.now() + 700;
    this.needLeave = true;
    try {
      const cur = this.pl();
      await this.host.config.set(
        placementPatch(this.host.config.value, this.host.info.monitor, {
          edge: d.edge,
          side_pos: Math.round(d.pos * 1000) / 1000,
          offset_x: d.edge === "top" ? d.off : cur.offset_x,
          align: d.edge === "top" ? "center" : cur.align,
        }),
      );
    } finally {
      this.drag = null;
      this.host.hub.capture(false);
      this.layout();
    }
  }

  // ───────── eventos ─────────

  private bindEvents(): void {
    const { hub, config } = this.host;

    // El cursor se mide en Rust (la ventana deja pasar los clics): llega como "zona bajo el cursor".
    this.offs.push(
      hub.onOver((id) => {
        const mine = id === "island" || id === "island-open";
        if (!mine) {
          this.hovering = false;
          this.needLeave = false;
          clearTimeout(this.timers.expand);
          if (this.expanded) this.maybeCollapseSoon();
          return;
        }
        this.hovering = true;
        clearTimeout(this.timers.collapse);
        if (id === "island" && !this.expanded && config.value.hover_expand && !this.needLeave) {
          clearTimeout(this.timers.expand);
          // Espera a que el cursor se quede quieto: pasar de largo (p. ej. hacia el botón "+" del navegador) no abre nada.
          this.timers.expand = window.setTimeout(() => {
            if (performance.now() >= this.noExpandUntil && this.hovering) this.expand();
          }, config.value.island.expand_delay_ms);
        }
      }),
    );

    const root = this.root;
    // Con clic: si la isla es sólida en reposo, un clic la abre.
    this.compactView.addEventListener("click", () => {
      if (!this.expanded) this.open(this.activeId, !config.value.hover_expand);
    });
    root.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const now = performance.now();
        if (!this.expanded) {
          // Rueda sobre la isla compacta: solo la consumen los módulos que lo pidan.
          clearTimeout(this.timers.expand);
          this.noExpandUntil = now + 1800;
          for (const en of this.entries) if (en.inst.onCompactWheel?.(e.deltaY)) break;
          return;
        }
        // La rueda ya no cambia de módulo (impedía desplazar listas largas): solo desplaza lo que esté bajo el cursor.
        for (let n: HTMLElement | null = e.target as HTMLElement; n && n !== root; n = n.parentElement) {
          if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) {
            n.scrollTop += e.deltaY;
            break;
          }
        }
      },
      { passive: false },
    );
    this.pinBtn.title = t("tab.pin");
  }
}

export const ISLAND_SIZES = { EXP, COMPACT_H, SPRING_MS };
