import { call, on } from "./ipc";
import { h } from "./dom";
import { t } from "./i18n";
import type { Host } from "./host";
import { rectOf, type Rect } from "./regions";
import { AutoHide } from "./autohide";
import type { PinnedApp, RunningApp } from "./types";

const MAX = 1.5; // ampliación máxima al pasar el cursor
const REACH = 84; // distancia (px) a la que deja de afectar

interface Item {
  key: string;
  name: string;
  exe: string;
  args: string;
  pinned: boolean;
  run?: RunningApp;
}

const keyOf = (p: string) => p.toLowerCase();

/** Color pastel estable a partir del nombre (para el avatar cuando no hay icono). */
function pastel(name: string): string {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${n % 360} 70% 82%)`;
}

/**
 * Barra de tareas: apps fijadas y abiertas, pegada al borde inferior (encima de la
 * barra de Windows si esta es visible). Clic = abrir/enfocar. Clic derecho = menú.
 */
export class Dock {
  private bar = h("div", { class: "dock-bar" });
  private tip = h("div", { class: "dock-tip" });
  private menu: HTMLElement | null = null;
  private items: Item[] = [];
  private running: RunningApp[] = [];
  private icons = new Map<string, string>();
  private offs: Array<() => void> = [];
  private raf = 0;
  private lastX = 0;
  private hot = false;
  private ah: AutoHide;
  private winTimer = 0;
  private popFor = "";
  private justPinned = "";

  constructor(
    private root: HTMLElement,
    private host: Host,
  ) {
    root.classList.add("dock");
    this.ah = new AutoHide(
      host,
      "dock",
      ["dock", "dock-menu", "edge-dock"],
      () => this.host.config.value.dock.auto_hide,
      () => this.restRect(),
      () => this.edgeRect(),
      () => this.menu !== null,
      (away) => {
        this.root.classList.toggle("away", away);
        if (away) {
          this.closeMenu();
          this.tip.classList.remove("on");
        }
        this.syncRegions();
      },
    );
    root.append(h("div", { class: "dock-ear l" }), this.bar, h("div", { class: "dock-ear r" }), this.tip);
    this.bindEvents();
    this.layout();
    void this.start();
  }

  private async start(): Promise<void> {
    void this.ah.start();
    this.offs.push(
      await on<RunningApp[]>("apps:update", (a) => {
        this.running = a;

        this.rebuild();
      }),
      await on("apps:icons-ready", () => void this.loadIcons()),
    );
    try {
      this.running = await call<RunningApp[]>("apps_running");
    } catch {
      /* sin backend */
    }
    this.rebuild();
  }

  dispose(): void {
    this.offs.forEach((f) => f());
    cancelAnimationFrame(this.raf);
    clearTimeout(this.winTimer);
    this.ah.dispose();
    this.closeMenu();
    this.host.hub.remove("dock");
    this.host.hub.remove("dock-menu");
  }

  // ───────── geometría ─────────

  layout(): void {
    const { info } = this.host;
    const r = this.root;
    // Con la barra de Windows oculta, el dock va pegado al borde inferior (flota sobre las ventanas,
    // o sobre la franja reservada si se activó "reservar espacio"). Con la barra visible, justo encima de ella.
    r.style.bottom = this.host.config.value.dock.replace_taskbar ? "0px" : `${info.insets[3]}px`;
    r.style.right = "";
    r.style.left = `calc(50% + ${(info.insets[0] - info.insets[2]) / 2}px)`;
    this.syncRegions();
  }

  /** Rectángulo de la barra en reposo (px lógicos), con orejas; no depende de si está escondida. */
  private restRect(): Rect | null {
    const w = this.bar.offsetWidth + 28;
    const h = this.bar.offsetHeight;
    if (!w || this.root.classList.contains("empty")) return null;
    const rr = this.root.getBoundingClientRect();
    const bottom = parseFloat(this.root.style.bottom) || 0;
    return { x: rr.left + rr.width / 2 - w / 2, y: window.innerHeight - bottom - h, w, h };
  }

  /** Franja pegada al borde inferior que hace reaparecer la barra escondida. */
  private edgeRect(): Rect | null {
    const r = this.restRect();
    return r ? { x: r.x - 140, y: window.innerHeight - 5, w: r.w + 280, h: 6 } : null;
  }

  private syncRegions(): void {
    const { hub } = this.host;
    this.ah.refresh();
    if (this.ah.away) {
      hub.remove("dock");
      hub.remove("dock-menu");
      return;
    }
    if (!this.items.length && !this.host.config.value.dock.replace_taskbar) {
      hub.remove("dock");
      hub.remove("dock-menu");
      return;
    }
    // Incluye el hueco de los iconos ampliados por encima de la barra.
    // Se calcula desde el diseño (no con getBoundingClientRect): al reaparecer, la barra todavía está
    // desplazada por la animación y su caja real caería fuera de pantalla → el ratón "no la detectaba".
    const rest = this.restRect();
    if (!rest) {
      hub.remove("dock");
      return;
    }
    const r: Rect = { x: rest.x + 14 - 40, y: rest.y - 26, w: rest.w - 28 + 80, h: rest.h + 26 };
    hub.set("dock", r, true);
    if (this.menu) hub.set("dock-menu", rectOf(this.menu, 6), true);
    else hub.remove("dock-menu");
  }

  // ───────── datos ─────────

  private merge(): Item[] {
    const cfg = this.host.config.value.dock;
    const out: Item[] = [];
    const seen = new Set<string>();
    for (const p of cfg.pinned) {
      const k = keyOf(p.path);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ key: k, name: p.name, exe: p.path, args: p.args, pinned: true, run: this.running.find((r) => keyOf(r.exe) === k) });
    }
    if (cfg.show_running) {
      for (const r of this.running) {
        const k = keyOf(r.exe);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ key: k, name: r.name, exe: r.exe, args: "", pinned: false, run: r });
      }
    }
    return out;
  }

  /** Vuelve a pintar la barra (llamar tras cambiar apps abiertas o configuración). */
  rebuild(): void {
    this.items = this.merge();
    const start = this.host.config.value.dock.replace_taskbar;
    this.root.classList.toggle("empty", this.items.length === 0 && !start);
    this.root.classList.toggle("no-magnify", !this.host.config.value.dock.magnify);
    const sepAt = this.items.findIndex((i) => !i.pinned);
    const kids: Node[] = [];
    if (start) {
      kids.push(this.startButton());
      if (this.items.length) kids.push(h("div", { class: "dock-sep" }));
    }
    this.items.forEach((it, i) => {
      if (i === sepAt && i > 0) kids.push(h("div", { class: "dock-sep" }));
      kids.push(this.render(it));
    });
    this.bar.replaceChildren(...kids);
    void this.loadIcons();
    requestAnimationFrame(() => this.syncRegions());
  }

  /** Botón de Inicio (logo de Windows) para cuando la barra nativa está oculta. */
  private startButton(): HTMLElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "24");
    svg.setAttribute("height", "24");
    svg.innerHTML = '<g fill="currentColor"><rect x="3.5" y="3.5" width="8" height="8" rx="1.6"/><rect x="12.5" y="3.5" width="8" height="8" rx="1.6"/><rect x="3.5" y="12.5" width="8" height="8" rx="1.6"/><rect x="12.5" y="12.5" width="8" height="8" rx="1.6"/></g>';
    const el = h("button", { class: "dock-item dock-start", type: "button", "aria-label": t("dock.start") }, h("div", { class: "dock-ico" }, svg));
    el.addEventListener("click", () => void call("start_menu").catch(() => {}));
    el.addEventListener("pointerenter", () => {
      this.tip.replaceChildren(h("b", {}, t("dock.start")));
      this.tip.style.left = `${el.getBoundingClientRect().left + el.offsetWidth / 2 - this.root.getBoundingClientRect().left}px`;
      this.tip.classList.add("on");
    });
    el.addEventListener("pointerleave", () => this.tip.classList.remove("on"));
    return el;
  }

  private async loadIcons(): Promise<void> {
    const need = this.items.map((i) => i.exe).filter((e) => !this.icons.has(e));
    if (!need.length) return;
    try {
      const got = await call<Record<string, string>>("apps_icons", { exes: need });
      let any = false;
      for (const [exe, url] of Object.entries(got)) {
        this.icons.set(exe, url);
        any = true;
      }
      if (any) this.paintIcons();
    } catch {
      /* sin backend */
    }
  }

  private paintIcons(): void {
    this.bar.querySelectorAll<HTMLElement>(".dock-item").forEach((el) => {
      const exe = el.dataset.exe ?? "";
      const url = this.icons.get(exe);
      const holder = el.querySelector<HTMLElement>(".dock-ico");
      if (url && holder && !holder.querySelector("img")) holder.replaceChildren(h("img", { src: url, alt: "", draggable: false }));
    });
  }

  private render(it: Item): HTMLElement {
    const url = this.icons.get(it.exe);
    const ico = h(
      "div",
      { class: "dock-ico" },
      url ? h("img", { src: url, alt: "", draggable: false }) : h("span", { class: "dock-letter", style: `background:${pastel(it.name)}` }, (it.name[0] ?? "?").toUpperCase()),
    );
    const dots = h("div", { class: "dock-dots" }, ...Array.from({ length: Math.min(3, it.run?.count ?? 0) }, () => h("i")));
    const el = h(
      "button",
      {
        class: `dock-item${it.run ? " running" : ""}${it.run?.focused ? " focused" : ""}${it.key === this.justPinned ? " pin-pop" : ""}`,
        type: "button",
        "data-exe": it.exe,
        "aria-label": it.name,
      },
      ico,
      dots,
    );
    el.addEventListener("click", () => this.activate(it, el));
    el.addEventListener("auxclick", (e) => {
      if (e.button === 1) void this.launch(it, el);
    });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.openMenu(it, el);
    });
    if (it.pinned) this.bindReorder(it, el);
    el.addEventListener("pointerenter", () => {
      clearTimeout(this.winTimer);
      // Otro icono: se cierra la lista de ventanas del anterior.
      if (this.menu && this.popFor && this.popFor !== it.key) this.closeMenu();
      if ((it.run?.windows.length ?? 0) > 1) {
        this.tip.classList.remove("on");
        this.winTimer = window.setTimeout(() => this.openWindows(it, el), 160);
      } else this.showTip(it, el);
    });
    el.addEventListener("pointerleave", () => {
      clearTimeout(this.winTimer);
      this.tip.classList.remove("on");
    });
    return el;
  }

  /** Arrastrar un icono fijado para cambiar su orden (mantén el clic y muévelo). */
  private bindReorder(it: Item, el: HTMLElement): void {
    let startX = 0;
    let id = -1;
    let drag = false;
    let dx = 0;
    const pinnedEls = () => [...this.bar.querySelectorAll<HTMLElement>(".dock-item")].filter((e) => this.items.find((i) => i.exe === e.dataset.exe)?.pinned);
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      startX = e.clientX;
      id = e.pointerId;
      drag = false;
      dx = 0;
    });
    el.addEventListener("pointermove", (e) => {
      if (e.pointerId !== id) return;
      dx = e.clientX - startX;
      if (!drag && Math.abs(dx) > 7) {
        drag = true;
        el.setPointerCapture(id);
        el.classList.add("reorder");
        this.tip.classList.remove("on");
        this.closeMenu();
      }
      if (drag) el.style.translate = `${dx}px 0`;
    });
    const end = (commit: boolean) => {
      if (id < 0) return;
      const was = drag;
      const r0 = el.getBoundingClientRect();
      id = -1;
      drag = false;
      el.classList.remove("reorder");
      el.style.translate = "";
      if (!was) return;
      // el clic que sigue al arrastre no debe abrir la app
      const stop = (ev: Event) => ev.stopImmediatePropagation();
      el.addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => el.removeEventListener("click", stop, true), 0);
      if (!commit) return;
      const list = pinnedEls();
      const me = list.indexOf(el);
      const cx = r0.left + r0.width / 2;
      let to = 0;
      for (const o of list) {
        if (o === el) continue;
        const b = o.getBoundingClientRect();
        if (cx > b.left + b.width / 2) to++;
      }
      to = Math.max(0, Math.min(list.length - 1, to));
      if (to === me) return;
      const cur = [...this.host.config.value.dock.pinned];
      const from = cur.findIndex((p) => keyOf(p.path) === it.key);
      if (from < 0 || to >= cur.length) return;
      const [m] = cur.splice(from, 1);
      cur.splice(to, 0, m);
      void this.setPinned(cur);
    };
    el.addEventListener("pointerup", () => end(true));
    el.addEventListener("pointercancel", () => end(false));
  }

  /** Lista de ventanas de una app con varias abiertas: clic en una para ir a ella (sin Alt+Tab). */
  private openWindows(it: Item, anchor: HTMLElement): void {
    const wins = it.run?.windows ?? [];
    if (wins.length < 2 || (this.menu && this.popFor === it.key)) return;
    this.closeMenu();
    const fg = it.run?.focused ? it.run.hwnd : -1;
    const rows: HTMLElement[] = [h("div", { class: "dock-mh" }, `${it.name} · ${wins.length} ${t("dock.windows").toLowerCase()}`)];
    for (const w of wins) {
      const title = w.title.length > 46 ? `${w.title.slice(0, 45)}…` : w.title;
      rows.push(
        h("button", { class: `dock-mi dock-win${w.hwnd === fg ? " cur" : ""}`, type: "button", title: w.title, onClick: () => {
          this.closeMenu();
          void call("app_focus", { hwnd: w.hwnd }).catch((e) => console.error("[blannn] enfocar:", e));
        } }, title || it.name),
      );
    }
    this.mountMenu(h("div", { class: "dock-menu dock-wins" }, ...rows), anchor, it.key);
  }

  private mountMenu(menu: HTMLElement, anchor: HTMLElement, popFor = ""): void {
    const a = anchor.getBoundingClientRect();
    const rr = this.root.getBoundingClientRect();
    menu.style.left = `${a.left - rr.left + a.width / 2}px`;
    this.root.append(menu);
    this.menu = menu;
    this.popFor = popFor;
    this.tip.classList.remove("on");
    requestAnimationFrame(() => {
      menu.classList.add("on");
      this.syncRegions();
    });
  }

  // ───────── acciones ─────────

  private activate(it: Item, el: HTMLElement): void {
    if (it.run) void call("app_focus", { hwnd: it.run.hwnd }).catch((e) => console.error("[blannn] enfocar:", e));
    else void this.launch(it, el);
  }

  private async launch(it: Item, el: HTMLElement): Promise<void> {
    el.classList.remove("bounce");
    void el.offsetWidth;
    el.classList.add("bounce");
    try {
      await call("app_launch", { path: it.exe, args: it.args });
    } catch (e) {
      console.error("[blannn] abrir app:", e);
    }
  }

  private async setPinned(list: PinnedApp[]): Promise<void> {
    await this.host.config.set({ dock: { pinned: list } });
  }

  private pin(it: Item): void {
    const cur = this.host.config.value.dock.pinned;
    if (cur.some((p) => keyOf(p.path) === it.key)) return;
    this.justPinned = it.key; // el icono "salta" al reconstruir la barra, para que se vea que quedó anclado
    void this.setPinned([...cur, { name: it.name, path: it.exe, args: it.args }]).finally(() => setTimeout(() => (this.justPinned = ""), 800));
  }

  private unpin(it: Item): void {
    void this.setPinned(this.host.config.value.dock.pinned.filter((p) => keyOf(p.path) !== it.key));
  }

  private move(it: Item, dir: -1 | 1): void {
    const cur = [...this.host.config.value.dock.pinned];
    const i = cur.findIndex((p) => keyOf(p.path) === it.key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    void this.setPinned(cur);
  }

  // ───────── menú contextual ─────────

  private openMenu(it: Item, anchor: HTMLElement): void {
    this.closeMenu();
    const mk = (text: string, fn: () => void, cls = "") =>
      h("button", { class: `dock-mi ${cls}`, type: "button", onClick: () => { this.closeMenu(); fn(); } }, text);
    const rows: HTMLElement[] = [h("div", { class: "dock-mh" }, it.name)];
    if (it.run) rows.push(mk(t("dock.focus"), () => this.activate(it, anchor)));
    rows.push(mk(t("dock.new"), () => void this.launch(it, anchor)));
    rows.push(it.pinned ? mk(t("dock.unpin"), () => this.unpin(it)) : mk(t("dock.pin"), () => this.pin(it)));
    if (it.pinned) {
      rows.push(h("div", { class: "dock-mrow" }, mk("←", () => this.move(it, -1), "sq"), mk("→", () => this.move(it, 1), "sq")));
    }
    this.mountMenu(h("div", { class: "dock-menu" }, ...rows), anchor);
  }

  private closeMenu(): void {
    if (!this.menu) return;
    this.menu.remove();
    this.menu = null;
    this.popFor = "";
    this.syncRegions();
  }

  // ───────── puntero: ampliación y etiqueta ─────────

  private showTip(it: Item, el: HTMLElement): void {
    if (this.menu) return;
    const title = it.run?.title && it.run.title !== it.name ? it.run.title : "";
    const kids: Node[] = [h("b", {}, it.name)];
    if (title) kids.push(h("span", {}, title.length > 30 ? `${title.slice(0, 29)}…` : title));
    this.tip.replaceChildren(...kids);
    const a = el.getBoundingClientRect();
    const rr = this.root.getBoundingClientRect();
    this.tip.style.left = `${a.left - rr.left + a.width / 2}px`;
    this.tip.classList.add("on");
  }

  private bindEvents(): void {
    const bar = this.bar;
    bar.addEventListener("pointermove", (e) => {
      this.lastX = e.clientX;
      this.hot = true;
      if (!this.raf) this.raf = requestAnimationFrame(() => ((this.raf = 0), this.magnify()));
    });
    bar.addEventListener("pointerleave", () => {
      this.hot = false;
      this.tip.classList.remove("on");
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.magnify();
    });
    // Un clic fuera del menú lo cierra; la cabecera del menú no hace nada.
    window.addEventListener("pointerdown", (e) => {
      if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu();
    });
    this.offs.push(
      this.host.hub.onOver((id) => {
        if (id === "dock" || id === "dock-menu") return;
        if (this.menu) this.closeMenu();
        // El cursor salió de la zona (la ventana dejó pasar los clics): se quita la ampliación.
        if (this.hot) {
          this.hot = false;
          this.tip.classList.remove("on");
          this.magnify();
        }
      }),
    );
  }

  private magnify(): void {
    const on = this.hot && this.host.config.value.dock.magnify;
    this.bar.querySelectorAll<HTMLElement>(".dock-item").forEach((el) => {
      let s = 1;
      if (on) {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const d = Math.abs(this.lastX - cx);
        // Campana suave: 1 en REACH, MAX en el centro.
        s = 1 + (MAX - 1) * Math.exp(-((d / (REACH * 0.62)) ** 2));
      }
      el.style.setProperty("--s", s.toFixed(3));
    });
    this.bar.classList.toggle("hot", on);
  }
}
