/**
 * "Liquid glass": lente de refracción para elementos pequeños (indicador de
 * pestaña, pulgar de los deslizadores, botones…).
 *
 * Es una adaptación a TypeScript "vanilla" del algoritmo de **glisse**
 * (https://github.com/0kzh/glisse, © Kelvin Zhang, licencia MIT):
 *  - perfil del bisel tipo "squircle" convexo,
 *  - ley de Snell con índice de refracción 1,5 para saber cuánto se desvía cada rayo,
 *  - un mapa de desplazamiento (canvas) que alimenta a `feDisplacementMap`,
 *  - tres canales (R/G/B) con factores 1,035 / 1 / 0,965 → dispersión cromática,
 *  - brillo de borde (luz desde arriba a la izquierda) como imagen aparte.
 * Se usa como `backdrop-filter: url(#id)`, que WebView2 (Chromium) soporta.
 *
 * Limitación honesta: un WebView transparente no puede refractar el escritorio
 * (el "fondo" del filtro es solo lo que la propia página pinta debajo), así que
 * el efecto se aplica a lo que hay *dentro* de blannn.
 */

const NS = "http://www.w3.org/2000/svg";
const MAX_CACHE = 32;

interface Entry {
  id: string;
  filter: string; // url("#id")
  rim: string; // url("data:…")
  node: SVGFilterElement;
  uses: number;
}

const cache = new Map<string, Entry>();
let defs: SVGDefsElement | null = null;
let enabled = true;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function container(): SVGDefsElement {
  if (defs) return defs;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "position:absolute;width:0;height:0;pointer-events:none";
  defs = document.createElementNS(NS, "defs");
  svg.append(defs);
  document.body.prepend(svg);
  return defs;
}

/** Perfil de desplazamiento del bisel (ley de Snell, vidrio n = 1,5). */
function profile(bezel: number, thickness: number): { samples: Float32Array; maximum: number } {
  const samples = new Float32Array(96);
  let maximum = 0.0001;
  for (let i = 0; i < samples.length; i++) {
    const t = Math.max(0.001, i / (samples.length - 1));
    const surface = (1 - (1 - t) ** 4) ** 0.25; // squircle convexo
    const incident = Math.atan((1 - t) ** 3 / surface ** 3);
    const refracted = Math.asin(Math.sin(incident) / 1.5);
    samples[i] = Math.tan(incident - refracted) * (thickness + surface * bezel);
    maximum = Math.max(maximum, samples[i]!);
  }
  return { samples, maximum };
}

/** Distancia con signo al borde de un rectángulo redondeado y su normal exterior. */
function edgeOf(px: number, py: number, hw: number, hh: number, r: number): { d: number; nx: number; ny: number } {
  const qx = Math.abs(px) - hw + r;
  const qy = Math.abs(py) - hh + r;
  const sx = px < 0 ? -1 : 1;
  const sy = py < 0 ? -1 : 1;
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy) || 1;
    return { d: len - r, nx: (qx / len) * sx, ny: (qy / len) * sy };
  }
  if (qx > qy) return { d: qx - r, nx: sx, ny: 0 };
  return { d: qy - r, nx: 0, ny: sy };
}

function build(width: number, height: number, radius: number, dispersion: boolean): Entry | null {
  const density = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.max(2, Math.ceil(width * density));
  const ch = Math.max(2, Math.ceil(height * density));
  if (cw * ch > 360_000) return null; // demasiado grande: no compensa (isla, paneles)
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const short = Math.min(width, height);
  const bezel = clamp(short * 0.18, 3, 12);
  const thickness = clamp(short * 0.3, 6, 22);
  const { samples, maximum } = profile(bezel, thickness);
  const field = ctx.createImageData(cw, ch);
  const shine = ctx.createImageData(cw, ch);
  const r = clamp(radius, 0, short / 2);

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const px = ((x + 0.5) * width) / cw - width / 2;
      const py = ((y + 0.5) * height) / ch - height / 2;
      const e = edgeOf(px, py, width / 2, height / 2, r);
      const dist = -e.d; // distancia hacia dentro del borde
      let shift = 0;
      if (dist >= 0 && dist < bezel) {
        const s = (dist / bezel) * (samples.length - 1);
        const lo = Math.floor(s);
        const a = samples[lo]!;
        const b = samples[Math.min(lo + 1, samples.length - 1)]!;
        shift = a + (b - a) * (s - lo);
      }
      const i = (y * cw + x) * 4;
      field.data[i] = Math.round(127.5 + ((e.nx * shift) / maximum) * 127.5);
      field.data[i + 1] = Math.round(127.5 + ((e.ny * shift) / maximum) * 127.5);
      field.data[i + 2] = 128;
      field.data[i + 3] = 255;

      // Brillo de borde: luz desde arriba a la izquierda + eco abajo a la derecha.
      const light = -(e.nx + e.ny) * Math.SQRT1_2;
      const glint = Math.max(light, 0) ** 3;
      const echo = Math.max(-light, 0) ** 3;
      let alpha = 0;
      shine.data[i] = shine.data[i + 1] = shine.data[i + 2] = 255;
      if (dist >= 0) {
        const bands = [0.18, 0.42, 0.66].map((c) => Math.exp(-(((dist - c * 1) / 0.9) ** 2)));
        const peak = Math.max(...bands);
        alpha = peak * (0.1 + 0.8 * glint + 0.35 * echo) * 0.8;
        for (let c = 0; c < 3; c++) {
          shine.data[i + c] = Math.round(255 * (0.7 + 0.3 * (peak ? bands[c]! / peak : 0)));
        }
      }
      shine.data[i + 3] = Math.round(clamp(alpha, 0, 1) * 255);
    }
  }
  ctx.putImageData(field, 0, 0);
  const displacement = canvas.toDataURL();
  ctx.putImageData(shine, 0, 0);
  const rim = `url("${canvas.toDataURL()}")`;

  const id = `blannn-lens-${cache.size}-${Math.floor(performance.now())}`;
  const filter = document.createElementNS(NS, "filter") as SVGFilterElement;
  const set = (el: Element, attrs: Record<string, string | number>) => {
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  set(filter, { id, x: 0, y: 0, width, height, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
  const box = { x: 0, y: 0, width, height };
  const img = set(document.createElementNS(NS, "feImage"), { ...box, preserveAspectRatio: "none", result: "field" });
  img.setAttributeNS("http://www.w3.org/1999/xlink", "href", displacement);
  img.setAttribute("href", displacement);
  filter.append(img);
  const scale = maximum * 2;
  if (dispersion) {
    const channels: Array<[string, number, string]> = [
      ["r", 1.035, "1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"],
      ["g", 1, "0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0"],
      ["b", 0.965, "0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0"],
    ];
    for (const [name, factor, values] of channels) {
      filter.append(
        set(document.createElementNS(NS, "feDisplacementMap"), { in: "SourceGraphic", in2: "field", scale: scale * factor, xChannelSelector: "R", yChannelSelector: "G", result: `${name}-ray` }),
        set(document.createElementNS(NS, "feColorMatrix"), { in: `${name}-ray`, type: "matrix", values, result: name }),
      );
    }
    filter.append(
      set(document.createElementNS(NS, "feComposite"), { in: "r", in2: "g", operator: "arithmetic", k2: 1, k3: 1, result: "rg" }),
      set(document.createElementNS(NS, "feComposite"), { in: "rg", in2: "b", operator: "arithmetic", k2: 1, k3: 1 }),
    );
  } else {
    filter.append(set(document.createElementNS(NS, "feDisplacementMap"), { in: "SourceGraphic", in2: "field", scale, xChannelSelector: "R", yChannelSelector: "G" }));
  }
  container().append(filter);
  return { id, filter: `url("#${id}")`, rim, node: filter, uses: 0 };
}

function evict(): void {
  if (cache.size <= MAX_CACHE) return;
  for (const [k, e] of cache) {
    if (e.uses <= 0) {
      e.node.remove();
      cache.delete(k);
      if (cache.size <= MAX_CACHE) return;
    }
  }
}

function acquire(w: number, h: number, r: number, dispersion: boolean): Entry | null {
  const key = `${Math.round(w)}x${Math.round(h)}r${Math.round(r)}${dispersion ? "d" : ""}`;
  let e = cache.get(key);
  if (!e) {
    const made = build(Math.round(w), Math.round(h), r, dispersion);
    if (!made) return null;
    cache.set(key, (e = made));
    evict();
  }
  return e;
}

/** Activa o desactiva el efecto en toda la app (calidad "Ligero" = desactivado). */
export function setGlassEnabled(on: boolean): void {
  enabled = on;
  for (const el of lensed) update(el);
}

interface Lens {
  dispersion: boolean;
  entry: Entry | null;
  ro: ResizeObserver;
}
const lenses = new WeakMap<HTMLElement, Lens>();
const lensed = new Set<HTMLElement>();

function update(el: HTMLElement): void {
  const l = lenses.get(el);
  if (!l) return;
  const rect = el.getBoundingClientRect();
  // Se usa el tamaño de maquetación (sin transformaciones) para no regenerar durante animaciones.
  const w = el.offsetWidth || rect.width;
  const h = el.offsetHeight || rect.height;
  if (!enabled || w < 6 || h < 6) {
    if (l.entry) l.entry.uses--;
    l.entry = null;
    el.style.removeProperty("--lens-filter");
    el.style.removeProperty("--lens-rim");
    return;
  }
  const br = parseFloat(getComputedStyle(el).borderTopLeftRadius) || Math.min(w, h) / 2;
  const next = acquire(w, h, br, l.dispersion);
  if (next === l.entry) return;
  if (l.entry) l.entry.uses--;
  if (next) next.uses++;
  l.entry = next;
  if (next) {
    el.style.setProperty("--lens-filter", next.filter);
    el.style.setProperty("--lens-rim", next.rim);
  } else {
    el.style.removeProperty("--lens-filter");
    el.style.removeProperty("--lens-rim");
  }
}

/**
 * Convierte un elemento en una lente. En CSS: `backdrop-filter: var(--lens-filter, blur(6px))`
 * y `background-image: var(--lens-rim)` (ya lo hace la clase `.lens`).
 * Devuelve la función que lo deshace.
 */
export function lens(el: HTMLElement, opts: { dispersion?: boolean } = {}): () => void {
  el.classList.add("lens");
  const state: Lens = {
    dispersion: opts.dispersion ?? true,
    entry: null,
    ro: new ResizeObserver(() => update(el)),
  };
  lenses.set(el, state);
  lensed.add(el);
  state.ro.observe(el);
  update(el);
  return () => {
    state.ro.disconnect();
    if (state.entry) state.entry.uses--;
    lenses.delete(el);
    lensed.delete(el);
    el.classList.remove("lens");
    el.style.removeProperty("--lens-filter");
    el.style.removeProperty("--lens-rim");
  };
}

/** Observa el DOM y convierte en lente todo lo que lleve la clase `.glass` (módulos de usuario incluidos). */
export function autoLens(root: ParentNode = document): void {
  const scan = (node: ParentNode) => {
    node.querySelectorAll?.<HTMLElement>(".glass:not(.lens)").forEach((el) => lens(el, { dispersion: false }));
  };
  scan(root);
  new MutationObserver((muts) => {
    for (const m of muts) {
      m.addedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return;
        if (n.matches(".glass:not(.lens)")) lens(n, { dispersion: false });
        scan(n);
      });
    }
  }).observe(root === document ? document.body : (root as Node), { childList: true, subtree: true });
}
