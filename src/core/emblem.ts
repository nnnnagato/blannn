import { h } from "./dom";

/**
 * Emblema de blannn: una esfera negra con dos reflejos brillantes en forma de píldora
 * que hacen de "ojos". SVG + CSS puro (sin canvas ni librerías): casi no consume memoria.
 *  - Los ojos parpadean de vez en cuando.
 *  - `track`: los ojos siguen al cursor (solo mientras el emblema existe).
 *  - Al pasar el cursor encima la esfera se "aplasta" y recupera con un pequeño rebote.
 */
export function emblem(size = 32, opts: { track?: boolean } = {}): { el: HTMLElement; dispose: () => void } {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML =
    '<defs><radialGradient id="em-g" cx="36%" cy="28%" r="80%"><stop offset="0" stop-color="#34343a"/><stop offset=".55" stop-color="#0b0b0d"/><stop offset="1" stop-color="#000"/></radialGradient></defs>' +
    '<g class="em-body"><circle cx="32" cy="32" r="29.5" fill="url(#em-g)" stroke="rgba(255,255,255,.28)" stroke-width="1.4"/>' +
    '<g class="em-eyes"><g class="em-eye" transform="rotate(-32 38 24)"><rect x="35.2" y="15.5" width="5.6" height="17" rx="2.8" fill="#fff"/></g>' +
    '<g class="em-eye e2" transform="rotate(-32 49 28)"><rect x="46.2" y="20.5" width="5.6" height="15" rx="2.8" fill="#fff"/></g></g></g>';
  const el = h("span", { class: "emblem", style: `width:${size}px;height:${size}px` });
  el.append(svg);

  const look = svg.querySelector<SVGGElement>(".em-eyes")!;
  let raf = 0;
  let tx = 0;
  let ty = 0;
  const onMove = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, d / 180) * 6; // máx. 6 unidades del viewBox
    tx = (dx / d) * k - 2;
    ty = (dy / d) * k + 1;
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        look.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px)`;
      });
    }
  };
  if (opts.track) window.addEventListener("pointermove", onMove, { passive: true });
  return {
    el,
    dispose: () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
    },
  };
}
