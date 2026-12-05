import { h, clamp, icon } from "../core/dom";

export interface Slider {
  el: HTMLElement;
  set(v: number): void;
  readonly dragging: boolean;
}

const THUMB = 20;

/** Deslizador: el pulgar crece al sujetarlo. */
export function slider(opts: {
  value: number;
  onInput: (v: number) => void;
  onCommit?: (v: number) => void;
  hold: (on: boolean) => void;
  label: string;
  class?: string;
}): Slider {
  const fill = h("div", { class: "sl-fill" });
  const thumb = h("div", { class: "sl-thumb" });
  const el = h("div", { class: `sl ${opts.class ?? ""}`, role: "slider", "aria-label": opts.label, tabindex: -1 }, h("div", { class: "sl-track" }, fill), thumb);
  let dragging = false;
  let value = clamp(opts.value, 0, 1);

  const paint = () => el.style.setProperty("--v", String(value));
  const fromEvent = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    return clamp((e.clientX - r.left - THUMB / 2) / Math.max(1, r.width - THUMB), 0, 1);
  };
  el.addEventListener("pointerdown", (e) => {
    el.setPointerCapture(e.pointerId);
    dragging = true;
    el.classList.add("drag");
    opts.hold(true);
    value = fromEvent(e);
    paint();
    opts.onInput(value);
  });
  el.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    value = fromEvent(e);
    paint();
    opts.onInput(value);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove("drag");
    opts.hold(false);
    opts.onCommit?.(value);
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  paint();

  return {
    el,
    set(v) {
      if (dragging) return;
      value = clamp(v, 0, 1);
      paint();
    },
    get dragging() {
      return dragging;
    },
  };
}

/** Interruptor tipo "tinta": la perilla se estira al pulsar. */
export function toggle(value: boolean, onChange: (v: boolean) => void, disabled = false): { el: HTMLButtonElement; set(v: boolean): void } {
  const el = h("button", { class: "tg", role: "switch", "aria-checked": String(value), type: "button" }, h("span", { class: "tg-knob" }));
  let on = value;
  el.disabled = disabled;
  const paint = () => {
    el.classList.toggle("on", on);
    el.setAttribute("aria-checked", String(on));
  };
  el.addEventListener("pointerdown", () => el.classList.add("press"));
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) el.addEventListener(ev, () => el.classList.remove("press"));
  el.addEventListener("click", () => {
    on = !on;
    paint();
    onChange(on);
  });
  paint();
  return {
    el,
    set(v) {
      on = v;
      paint();
    },
  };
}

/** Control segmentado: el indicador es una píldora que se desliza con resorte. */
export function segmented<T extends string>(
  options: { value: T; label: string }[],
  value: T,
  onChange: (v: T) => void,
): { el: HTMLElement; set(v: T): void } {
  const buttons = options.map((o) =>
    h("button", { class: "seg-btn", type: "button", "data-v": o.value, onClick: () => onChange(o.value) }, o.label),
  );
  const ind = h("span", { class: "seg-ind" });
  const el = h("div", { class: "seg" }, ind, ...buttons);
  let first = true;
  const place = () => {
    const b = buttons.find((x) => x.classList.contains("on"));
    if (!b || !b.offsetWidth) return;
    ind.style.transition = first ? "none" : "";
    ind.style.width = `${b.offsetWidth}px`;
    ind.style.transform = `translateX(${b.offsetLeft}px)`;
    first = false;
  };
  const set = (v: T) => {
    buttons.forEach((b) => b.classList.toggle("on", b.dataset.v === v));
    place();
  };
  set(value);
  // La primera medida requiere que el control ya esté en el documento.
  requestAnimationFrame(() => {
    first = true;
    place();
  });
  return { el, set };
}

export function iconButton(name: string, label: string, onClick: () => void, extra = ""): HTMLButtonElement {
  return h("button", { class: `gbtn ${extra}`, type: "button", "aria-label": label, title: label, onClick }, icon(name, 20));
}

/** Selector numérico con − y +. */
export function stepper(opts: {
  value: number;
  min: number;
  max: number;
  step: number;
  fmt?: (v: number) => string;
  onChange: (v: number) => void;
}): HTMLElement {
  let v = opts.value;
  const out = h("b", {}, "");
  const paint = () => (out.textContent = opts.fmt ? opts.fmt(v) : String(v));
  const bump = (d: number) => {
    const n = clamp(v + d * opts.step, opts.min, opts.max);
    if (n === v) return;
    v = n;
    paint();
    opts.onChange(v);
  };
  paint();
  return h("div", { class: "st-num" }, h("button", { type: "button", "aria-label": "−", onClick: () => bump(-1) }, "−"), out, h("button", { type: "button", "aria-label": "+", onClick: () => bump(1) }, "+"));
}

/** Grupo de "píldoras" seleccionables (selección múltiple). */
export function chips(options: { value: string; label: string }[], selected: Set<string>, onToggle: (value: string) => void): HTMLElement {
  return h(
    "div",
    { class: "st-chips" },
    ...options.map((o) => h("button", { class: `st-chip${selected.has(o.value) ? " on" : ""}`, type: "button", onClick: () => onToggle(o.value) }, o.label)),
  );
}
