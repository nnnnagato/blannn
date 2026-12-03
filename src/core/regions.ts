import { call } from "./ipc";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Zonas de la ventana donde blannn "existe". Fuera de ellas los clics atraviesan
 * la ventana (así nunca tapa botones de otras apps). Se envían a Rust, que mide
 * el cursor y decide cuándo capturar el ratón.
 *
 *  - `solid`   → captura clics y rueda (isla abierta, dock, panel lateral…).
 *  - `trigger` → solo avisa de que el cursor está encima (isla en reposo).
 */
export class RegionHub {
  private map = new Map<string, { rect: Rect; solid: boolean }>();
  private overListeners = new Set<(id: string | null) => void>();
  private last = "";
  private queued = false;
  over: string | null = null;

  set(id: string, rect: Rect | null, solid: boolean): void {
    if (!rect) this.map.delete(id);
    else this.map.set(id, { rect, solid });
    this.schedule();
  }

  remove(id: string): void {
    this.set(id, null, false);
  }

  /** Mantiene el ratón capturado (p. ej. mientras se arrastra un deslizador). */
  capture(on: boolean): void {
    void call("overlay_capture", { on }).catch(() => {});
  }

  /** Cambia la zona bajo el cursor (lo llama main al recibir `blannn:over`). */
  setOver(id: string | null): void {
    this.over = id;
    this.overListeners.forEach((l) => l(id));
  }

  onOver(l: (id: string | null) => void): () => void {
    this.overListeners.add(l);
    return () => this.overListeners.delete(l);
  }

  private schedule(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.flush();
    });
  }

  private flush(): void {
    const list = [...this.map].map(([id, v]) => ({
      id,
      x: Math.round(v.rect.x),
      y: Math.round(v.rect.y),
      w: Math.round(v.rect.w),
      h: Math.round(v.rect.h),
      solid: v.solid,
    }));
    const s = JSON.stringify(list);
    if (s === this.last) return;
    this.last = s;
    void call("overlay_regions", { regions: list }).catch((e) => console.error("[blannn] regiones:", e));
  }

  /** Fuerza el reenvío (p. ej. tras recrearse la ventana en Rust). */
  resend(): void {
    this.last = "";
    this.schedule();
  }
}

/** Rectángulo de un elemento (sin transformaciones animadas) en px lógicos de la ventana. */
export function rectOf(el: HTMLElement, pad = 0): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left - pad, y: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 };
}
