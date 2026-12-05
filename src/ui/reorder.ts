/**
 * Reordenar elementos arrastrándolos (sin librerías). El elemento arrastrado sigue al puntero, los demás se
 * apartan con un resorte y al soltar se asienta en su hueco. El DOM solo se reordena al final, en el mismo
 * fotograma en que se limpian las transformaciones, así que no hay saltos.
 *
 * Solo anima `transform`: no fuerza el diseño en cada movimiento (las medidas se toman una vez al empezar).
 */
export interface ReorderOptions {
  container: HTMLElement;
  axis: "x" | "y";
  /** Elementos ordenables, en su orden actual. */
  items: () => HTMLElement[];
  /** Si se indica, solo se empieza a arrastrar desde este selector (p. ej. un asa). */
  handle?: string;
  /** Distancia en px antes de considerar que es un arrastre y no un clic. */
  threshold?: number;
  /** Se llama al empezar y al terminar (para mantener abierta la isla, etc.). */
  onActive?: (on: boolean) => void;
  /** El elemento `from` pasó a la posición `to`. El llamador reordena sus datos. */
  onMove: (from: number, to: number) => void;
}

interface Slot {
  start: number;
  end: number;
  size: number;
}

export function reorderable(opts: ReorderOptions): () => void {
  const { container, axis } = opts;
  const threshold = opts.threshold ?? 6;
  const horizontal = axis === "x";
  const prop = horizontal ? "clientX" : "clientY";
  let state: { id: number; start: number; els: HTMLElement[]; slots: Slot[]; from: number; to: number; moving: boolean; dx: number; gap: number; lo: number; hi: number } | null = null;

  const shift = (el: HTMLElement, d: number) => (el.style.transform = d ? (horizontal ? `translateX(${d}px)` : `translateY(${d}px)`) : "");

  const measure = (els: HTMLElement[]): Slot[] =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const start = horizontal ? r.left : r.top;
      const size = horizontal ? r.width : r.height;
      return { start, end: start + size, size };
    });

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || state) return;
    const target = e.target as HTMLElement;
    if (opts.handle && !target.closest(opts.handle)) return;
    const els = opts.items();
    const from = els.findIndex((el) => el.contains(target));
    if (from < 0 || els.length < 2) return;
    const slots = measure(els);
    const gap = els.length > 1 ? Math.max(0, slots[1].start - slots[0].end) : 0;
    state = { id: e.pointerId, start: e[prop], els, slots, from, to: from, moving: false, dx: 0, gap, lo: slots[0].start - slots[from].start, hi: slots[slots.length - 1].end - slots[from].end };
  };

  const move = (e: PointerEvent) => {
    const s = state;
    if (!s || e.pointerId !== s.id) return;
    const raw = e[prop] - s.start;
    if (!s.moving) {
      if (Math.abs(raw) < threshold) return;
      s.moving = true;
      try {
        container.setPointerCapture(s.id);
      } catch {
        /* el puntero ya terminó */
      }
      container.classList.add("sorting");
      s.els[s.from].classList.add("moving");
      opts.onActive?.(true);
    }
    s.dx = Math.min(s.hi, Math.max(s.lo, raw));
    const me = s.slots[s.from];
    const c = (me.start + me.end) / 2 + s.dx;
    // Posición de destino: cuántos de los demás tienen su centro antes que el del arrastrado.
    let to = 0;
    s.slots.forEach((sl, i) => {
      if (i !== s.from && (sl.start + sl.end) / 2 < c) to++;
    });
    s.to = to;
    const step = me.size + s.gap;
    s.els.forEach((el, i) => {
      if (i === s.from) return shift(el, s.dx);
      if (s.from < to && i > s.from && i <= to) shift(el, -step);
      else if (s.from > to && i >= to && i < s.from) shift(el, step);
      else shift(el, 0);
    });
  };

  const finish = (commit: boolean) => {
    const s = state;
    if (!s) return;
    state = null;
    try {
      container.releasePointerCapture(s.id);
    } catch {
      /* ya liberado */
    }
    if (!s.moving) return;
    const el = s.els[s.from];
    const to = commit ? s.to : s.from;
    const me = s.slots[s.from];
    const target = s.slots[to];
    // Hueco final del arrastrado: alineado con el extremo del hueco al que llega.
    const final = to > s.from ? target.end - me.end : to < s.from ? target.start - me.start : 0;
    el.classList.remove("moving");
    shift(el, final);
    const done = () => {
      el.removeEventListener("transitionend", onEnd);
      clearTimeout(timer);
      // Misma pasada: se quitan las transformaciones y el llamador reordena (sin transición → sin salto).
      container.classList.remove("sorting");
      for (const x of s.els) {
        x.style.transition = "none";
        x.style.transform = "";
      }
      if (to !== s.from) opts.onMove(s.from, to);
      requestAnimationFrame(() => {
        for (const x of opts.items()) x.style.transition = "";
        opts.onActive?.(false);
      });
    };
    const onEnd = (ev: TransitionEvent) => {
      if (ev.target === el && ev.propertyName === "transform") done();
    };
    const timer = window.setTimeout(done, 420);
    el.addEventListener("transitionend", onEnd);
    // El clic que sigue al arrastre no debe activar el elemento.
    const stop = (ev: Event) => ev.stopImmediatePropagation();
    el.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => el.removeEventListener("click", stop, true), 0);
  };

  const up = (e: PointerEvent) => {
    if (state && e.pointerId === state.id) finish(true);
  };
  const cancel = (e: PointerEvent) => {
    if (state && e.pointerId === state.id) finish(false);
  };
  container.addEventListener("pointerdown", down);
  container.addEventListener("pointermove", move);
  container.addEventListener("pointerup", up);
  container.addEventListener("pointercancel", cancel);
  return () => {
    container.removeEventListener("pointerdown", down);
    container.removeEventListener("pointermove", move);
    container.removeEventListener("pointerup", up);
    container.removeEventListener("pointercancel", cancel);
  };
}
