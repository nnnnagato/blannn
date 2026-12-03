import { call, on } from "./ipc";
import { h, icon, fmtTime } from "./dom";
import { t, getLang } from "./i18n";
import type { Host } from "./host";
import { rectOf } from "./regions";
import type { ClaudeLimit, ClaudeLimits, ClaudeSession, ClaudeUsage } from "./types";

const MAX_RINGS = 4;
const R = 19;
const CIRC = 2 * Math.PI * R;

/** 12 345 → "12,3k"; 1 250 000 → "1,25M". */
export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2).replace(/\.?0+$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "")}k`;
  return String(n);
}

/** "claude-sonnet-5-5" → "Sonnet 5.5". */
export function prettyModel(id: string | null): string {
  if (!id) return "";
  const m = /claude-([a-z]+)-(\d+)(?:-(\d+))?/i.exec(id);
  if (!m) return id;
  const name = m[1].charAt(0).toUpperCase() + m[1].slice(1);
  return `${name} ${m[2]}${m[3] && m[3].length <= 2 ? `.${m[3]}` : ""}`;
}

/** Nivel de color del anillo: verde → amarillo → naranja → rojo. */
export function level(p: number): "g" | "y" | "o" | "r" {
  return p < 0.4 ? "g" : p < 0.65 ? "y" : p < 0.9 ? "o" : "r";
}

/** "51 min", "2 h 5 min" o, si falta más de un día, "jue 12:00 a. m.". */
export function fmtReset(epochSec: number | null, now = Date.now()): string {
  if (!epochSec) return "";
  const ms = epochSec * 1000 - now;
  if (ms <= 0) return t("side.resetsIn") + " 0 min";
  const min = Math.ceil(ms / 60000);
  if (min < 60) return `${t("side.resetsIn")} ${min} min`;
  if (min < 24 * 60) return `${t("side.resetsIn")} ${Math.floor(min / 60)} h ${min % 60} min`;
  const d = new Date(epochSec * 1000).toLocaleString(getLang(), { weekday: "short", hour: "numeric", minute: "2-digit" });
  return `${t("side.resets")} ${d}`;
}

function ringEl(): { svg: SVGSVGElement; arc: SVGCircleElement } {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 44 44");
  svg.setAttribute("class", "ring");
  const track = document.createElementNS(ns, "circle");
  const arc = document.createElementNS(ns, "circle");
  for (const c of [track, arc]) {
    c.setAttribute("cx", "22");
    c.setAttribute("cy", "22");
    c.setAttribute("r", String(R));
    c.setAttribute("fill", "none");
    c.setAttribute("stroke-width", "3.4");
  }
  track.setAttribute("class", "ring-track");
  arc.setAttribute("class", "ring-arc");
  arc.setAttribute("stroke-linecap", "round");
  arc.setAttribute("stroke-dasharray", `${CIRC}`);
  arc.setAttribute("transform", "rotate(-90 22 22)");
  svg.append(track, arc);
  return { svg, arc };
}

const ACCOUNT = "@account";

/**
 * Barra lateral de Claude: píldora negra pegada al borde con un anillo por cuenta/sesión
 * (color según el uso), el porcentaje debajo y un globo "Claude Usage" al pasar el cursor.
 * Incluye un botón de ajustes. Borde derecho o izquierdo (configurable).
 */
export class Side {
  private rings = h("div", { class: "side-rings" });
  private pop = h("div", { class: "side-pop" });
  private card = h("div", { class: "side-card" });
  private gear = h("button", { class: "side-gear", type: "button", "aria-label": t("side.settings") }, icon("gear", 18));
  private sessions: ClaudeSession[] = [];
  private limits: ClaudeLimits | null = null;
  private openId: string | null = null;
  private anchorY = 0;
  private closeT = 0;
  private openT = 0;
  private tick = 0;
  private offs: Array<() => void> = [];

  constructor(
    private root: HTMLElement,
    private host: Host,
  ) {
    root.classList.add("side");
    this.pop.append(this.card);
    root.append(h("div", { class: "side-ear t" }), this.rings, h("div", { class: "side-ear b" }), this.gear, this.pop);
    this.gear.addEventListener("click", () => void call("open_settings").catch(() => {}));
    this.pop.addEventListener("pointerenter", () => clearTimeout(this.closeT));
    this.pop.addEventListener("pointerleave", () => this.closeSoon());
    this.layout();
    void this.start();
  }

  private async start(): Promise<void> {
    this.offs.push(
      await on<ClaudeSession[]>("claude:update", (s) => this.update(s)),
      await on<ClaudeLimits | null>("claude:limits", (l) => this.setLimits(l)),
      this.host.hub.onOver((id) => {
        if (id !== "side" && id !== "side-pop") this.closeSoon(120);
      }),
    );
    try {
      this.limits = await call<ClaudeLimits | null>("claude_limits");
    } catch {
      this.limits = null;
    }
    try {
      this.update(await call<ClaudeSession[]>("claude_sessions"));
    } catch {
      this.update([]);
    }
  }

  dispose(): void {
    this.offs.forEach((f) => f());
    clearTimeout(this.closeT);
    clearTimeout(this.openT);
    clearInterval(this.tick);
    this.host.hub.remove("side");
    this.host.hub.remove("side-pop");
  }

  // ───────── geometría ─────────

  layout(): void {
    const { info, config } = this.host;
    const edge = config.value.side.edge;
    const r = this.root;
    r.dataset.edge = edge;
    r.style.left = r.style.right = "";
    if (edge === "left") r.style.left = `${info.insets[0]}px`;
    else r.style.right = `${info.insets[2]}px`;
    const top = info.insets[1];
    const usable = info.height - top - info.insets[3];
    r.style.top = `${top + usable / 2}px`;
    this.syncRegions();
  }

  private syncRegions(): void {
    const { hub } = this.host;
    hub.set("side", rectOf(this.rings, 4), true);
    hub.set("side-gear", rectOf(this.gear, 4), true);
    if (this.openId !== null) hub.set("side-pop", rectOf(this.pop), true);
    else hub.remove("side-pop");
  }

  // ───────── datos ─────────

  private setLimits(l: ClaudeLimits | null): void {
    this.limits = l;
    this.paint();
    if (this.openId !== null) this.paintPop();
  }

  private update(list: ClaudeSession[]): void {
    this.sessions = list.slice(0, MAX_RINGS);
    this.paint();
    if (this.openId !== null) {
      if (this.openId === "" || this.openId === ACCOUNT || this.sessions.some((s) => s.id === this.openId)) this.paintPop();
      else this.close();
    }
  }

  private pct(s: ClaudeSession): number {
    const win = Math.max(1000, this.host.config.value.side.context_window);
    return Math.max(0, Math.min(1, (s.usage?.context ?? 0) / win));
  }

  private item(id: string, p: number, cls: string, label: string): HTMLElement {
    const { svg, arc } = ringEl();
    arc.setAttribute("stroke-dashoffset", String(CIRC * (1 - p)));
    const b = h(
      "button",
      { class: `ring-btn lv-${level(p)} ${cls}`, type: "button", "data-id": id, "aria-label": label },
      svg,
      h("span", { class: "ring-in" }, icon("spark", 17)),
    );
    b.addEventListener("pointerenter", () => this.hover(id, b));
    return h("div", { class: "ring-item" }, b, h("span", { class: "ring-pct" }, `${Math.round(p * 100)}%`));
  }

  private paint(): void {
    const els: HTMLElement[] = [];
    const five = this.limits?.fiveHour;
    if (five) els.push(this.item(ACCOUNT, five.pct / 100, "account", t("side.account")));
    for (const s of this.sessions) els.push(this.item(s.id, this.pct(s), s.status, s.project));
    if (!els.length) els.push(this.item("", 0, "idle empty", t("side.usage")));
    this.rings.replaceChildren(...els);
    requestAnimationFrame(() => this.syncRegions());
  }

  // ───────── globo flotante ─────────

  private hover(id: string, el: HTMLElement): void {
    clearTimeout(this.closeT);
    clearTimeout(this.openT);
    this.openT = window.setTimeout(() => this.open(id, el), this.openId !== null ? 0 : 90);
  }

  private open(id: string, el: HTMLElement): void {
    const rr = this.root.getBoundingClientRect();
    const a = el.getBoundingClientRect();
    this.anchorY = a.top + a.height / 2 - rr.top;
    this.openId = id;
    this.root.classList.add("pop-open");
    this.paintPop();
    clearInterval(this.tick);
    this.tick = window.setInterval(() => this.paintTimes(), 1000);
  }

  private close(): void {
    if (this.openId === null) return;
    this.openId = null;
    this.root.classList.remove("pop-open");
    clearInterval(this.tick);
    this.tick = 0;
    this.syncRegions();
  }

  private closeSoon(delay = 260): void {
    clearTimeout(this.openT);
    clearTimeout(this.closeT);
    this.closeT = window.setTimeout(() => this.close(), delay);
  }

  private line(s: ClaudeSession): string {
    if (s.status === "attention") return s.message || t("claude.attention");
    if (s.status === "working") {
      const k = s.tool ? `claude.verb.${s.tool}` : "";
      const v = k ? t(k) : t("claude.working");
      const verb = v === k ? (s.tool ?? t("claude.working")) : v;
      return s.detail ? `${verb} · ${s.detail}` : verb;
    }
    return t("claude.idle");
  }

  /** Bloque "título · se reinicia / barra / % usado", como en la referencia. */
  private meter(title: string, p: number, resets: string, epoch: number | null): HTMLElement {
    const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
    return h(
      "div",
      { class: `sp-meter lv-${level(p)}` },
      h("div", { class: "sp-mh" }, h("span", {}, title), h("em", { "data-reset": epoch ?? "" }, resets)),
      h("div", { class: "sp-bar" }, h("i", { style: `width:${pct}%` })),
      h("div", { class: "sp-used" }, `${pct}% ${t("side.used")}`),
    );
  }

  private limitMeters(l: ClaudeLimits | null): Node[] {
    const out: Node[] = [];
    const add = (title: string, v: ClaudeLimit | null | undefined) => {
      if (v) out.push(this.meter(title, v.pct / 100, fmtReset(v.resetsAt), v.resetsAt));
    };
    add(t("side.session"), l?.fiveHour);
    add(t("side.all"), l?.sevenDay);
    return out;
  }

  private paintPop(): void {
    const view = this.host.config.value.side.view;
    const kids: Array<Node | null> = [];
    const head = (txt: string, extra?: Node | null) =>
      h("div", { class: "sp-head" }, h("span", { class: "sp-logo" }, icon("spark", 15)), h("b", {}, txt), extra ?? null);

    if (this.openId === ACCOUNT || this.openId === "") {
      kids.push(head(t("side.usage")));
      const meters = this.limitMeters(this.limits);
      if (meters.length) kids.push(...meters);
      else kids.push(h("div", { class: "sp-sub" }, this.sessions.length ? t("side.nolimits") : t("claude.empty.hint")));
    } else {
      const s = this.sessions.find((x) => x.id === this.openId);
      if (!s) {
        kids.push(head(t("side.usage")), h("div", { class: "sp-sub" }, t("claude.empty")));
      } else {
        const model = prettyModel(s.usage?.model ?? null);
        kids.push(head(s.project, model ? h("span", { class: "chip" }, model) : null));
        if (view === "both" || view === "session") {
          kids.push(
            h(
              "div",
              { class: "sp-state" },
              h("span", { class: `dot ${s.status}` }),
              h("span", { class: "sp-line" }, this.line(s)),
              s.status === "idle" ? null : h("span", { class: "sp-time", "data-since": s.since_ms }, fmtTime(Date.now() - s.since_ms)),
            ),
          );
        }
        if (view === "both" || view === "tokens") kids.push(this.tokens(s.usage, this.pct(s)));
        else kids.push(this.meter(t("side.context"), this.pct(s), "", null));
      }
    }
    this.card.replaceChildren(...kids.filter((k): k is Node => !!k));
    // Posición: hacia dentro de la pantalla, centrada en el anillo, sin salirse de la ventana.
    requestAnimationFrame(() => {
      const hgt = this.card.offsetHeight;
      const { info } = this.host;
      const rr = this.root.getBoundingClientRect();
      let y = this.anchorY - hgt / 2;
      const absTop = rr.top + y;
      const minTop = info.insets[1] + 8;
      const maxTop = info.height - info.insets[3] - hgt - 8;
      y += Math.min(Math.max(absTop, minTop), Math.max(minTop, maxTop)) - absTop;
      this.pop.style.top = `${y}px`;
      this.pop.style.height = `${hgt}px`;
      this.pop.style.setProperty("--tail", `${Math.min(Math.max(this.anchorY - y, 18), Math.max(18, hgt - 18))}px`);
      this.syncRegions();
    });
  }

  private tokens(u: ClaudeUsage | undefined, pct: number): HTMLElement {
    const usage: ClaudeUsage = u ?? { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, context: 0, model: null, messages: 0 };
    const total = usage.input + usage.output + usage.cacheRead + usage.cacheCreation;
    const row = (name: string, n: number, cls: string) =>
      h(
        "div",
        { class: "sp-row" },
        h("span", { class: `sw ${cls}` }),
        h("span", { class: "sp-k" }, name),
        h("span", { class: "sp-v" }, fmtTokens(n)),
      );
    const meter = this.meter(t("side.context"), pct, `${fmtTokens(usage.context)} / ${fmtTokens(this.host.config.value.side.context_window)}`, null);
    return h(
      "div",
      { class: "sp-sec" },
      meter,
      h("div", { class: "sp-lbl" }, t("side.tokens"), h("span", {}, `${fmtTokens(total)} · ${usage.messages} msg`)),
      row(t("side.input"), usage.input, "a"),
      row(t("side.output"), usage.output, "b"),
      row(t("side.cacheRead"), usage.cacheRead, "c"),
      row(t("side.cacheWrite"), usage.cacheCreation, "d"),
    );
  }

  private paintTimes(): void {
    this.card.querySelectorAll<HTMLElement>(".sp-time").forEach((el) => {
      el.textContent = fmtTime(Date.now() - Number(el.dataset.since));
    });
    this.card.querySelectorAll<HTMLElement>("em[data-reset]").forEach((el) => {
      const v = Number(el.dataset.reset);
      if (v) el.textContent = fmtReset(v);
    });
  }

  /** Repinta (p. ej. tras cambiar la vista en Ajustes). */
  refresh(): void {
    this.paint();
    if (this.openId !== null) this.paintPop();
  }
}
