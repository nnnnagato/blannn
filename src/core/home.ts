import { call, on } from "./ipc";
import { h } from "./dom";
import { emblem } from "./emblem";
import type { Host } from "./host";
import type { MediaInfo, MediaSnapshot } from "./types";

/** Ancho (px) de la vista de reposo. */
export const HOME_W = 200;

/**
 * Vista de reposo de la isla: [barras de sonido] [hora] [carátula o emblema].
 * Vive en el núcleo (no es un módulo) para que SIEMPRE muestre datos en todos los monitores,
 * aunque algún módulo tarde en cargar. Las barras se mueven solo mientras suena algo.
 */
const SPEED = [7.3, 9.1, 6.2, 10.4, 8.0];
const PHASE = [0, 1.7, 3.1, 4.6, 2.2];

export class Home {
  readonly el: HTMLElement;
  private time = h("span", { class: "hm-time" });
  private art = h("img", { class: "hm-art", alt: "", draggable: false });
  private logo = emblem(22, { color: "#fff" });
  private track = "";
  private slot = h("span", { class: "hm-slot" }, this.logo.el, this.art);
  private timer = 0;
  private offs: Array<() => void> = [];
  private alive = true;
  private bars: HTMLElement[] = [];
  private shown = [0.4, 0.7, 0.5, 0.9, 0.4];
  private level = 0;
  private levelAt = 0;
  private playing = false;
  private raf = 0;
  private last = 0;

  constructor(private host: Host) {
    const eq = h("span", { class: "eq" }, h("i"), h("i"), h("i"), h("i"), h("i"));
    this.bars = Array.from(eq.children) as HTMLElement[];
    this.el = h("div", { class: "cv-home" }, eq, this.time, this.slot);
    this.art.style.display = "none";
    this.tick();
    void on<MediaInfo>("media:info", (i) => this.setInfo(i)).then((f) => this.keep(f));
    void on<number>("audio:level", (v) => {
      this.level = v;
      this.levelAt = performance.now();
    }).then((f) => this.keep(f));
    document.addEventListener("visibilitychange", () => this.syncLoop());
    void on<string | null>("media:thumb", (t) => this.setThumb(t)).then((f) => this.keep(f));
    void call<MediaSnapshot>("media_get")
      .then((s) => {
        this.setInfo(s.info);
        this.setThumb(s.thumb);
      })
      .catch(() => {});
  }

  private keep(f: () => void): void {
    if (this.alive) this.offs.push(f);
    else f();
  }

  private setInfo(i: MediaInfo): void {
    this.playing = !!(i.active && i.playing);
    const key = i.active ? `${i.title}|${i.artist}` : "";
    if (key && key !== this.track && this.track) this.logo.setState("done");
    else this.logo.setState(this.playing ? "search" : "idle");
    this.track = key;
    this.el.classList.toggle("playing", this.playing);
    this.syncLoop();
  }

  /** Las barras se animan (≈30 fps) solo mientras suena algo y la ventana es visible. */
  private syncLoop(): void {
    const need = this.alive && this.playing && !document.hidden;
    if (need && !this.raf) this.raf = requestAnimationFrame(this.frame);
    if (!need && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.bars.forEach((b) => (b.style.transform = ""));
    }
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    if (now - this.last < 33) return;
    this.last = now;
    // Nivel real del audio; si Rust no lo envía (medidor no disponible) se simula un nivel medio.
    const real = now - this.levelAt < 2000;
    const lvl = real ? Math.min(1, this.level * 1.6) : 0.55;
    const t = now / 1000;
    this.bars.forEach((b, i) => {
      const wave = 0.55 + 0.45 * Math.sin(t * SPEED[i] + PHASE[i]);
      const target = 0.2 + 0.8 * Math.min(1, lvl * wave * 1.25);
      const cur = this.shown[i];
      this.shown[i] = cur + (target - cur) * (target > cur ? 0.6 : 0.18); // sube rápido, baja suave
      b.style.transform = `scaleY(${this.shown[i].toFixed(3)})`;
    });
  };

  private setThumb(t: string | null): void {
    if (t) this.art.src = t;
    this.art.style.display = t ? "" : "none";
    this.logo.el.style.display = t ? "none" : "";
  }

  /** Repinta la hora (también al cambiar 12/24 h) y programa el siguiente minuto. */
  tick(): void {
    clearTimeout(this.timer);
    const d = new Date();
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (this.host.config.value.time_format === "24") {
      this.time.textContent = `${String(d.getHours()).padStart(2, "0")}:${mm}`;
    } else {
      const hh = d.getHours() % 12 || 12;
      this.time.textContent = `${String(hh).padStart(2, "0")}:${mm} ${d.getHours() < 12 ? "AM" : "PM"}`;
    }
    this.timer = window.setTimeout(() => this.tick(), 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50);
  }

  dispose(): void {
    this.alive = false;
    clearTimeout(this.timer);
    cancelAnimationFrame(this.raf);
    this.offs.forEach((f) => f());
    this.logo.dispose();
  }
}
