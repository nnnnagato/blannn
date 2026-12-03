type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

/** Crea un elemento. `class`, `on*` (eventos) y atributos normales. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === "class") {
      el.className = String(v);
    } else {
      el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(c));
  }
  return el;
}

const ICONS: Record<string, string> = {
  play: '<path d="M8.2 5.4v13.2c0 .8.9 1.3 1.6.8l9.6-6.6c.6-.4.6-1.2 0-1.6L9.8 4.6c-.7-.5-1.6 0-1.6.8z"/>',
  pause: '<rect x="6.2" y="4.8" width="4" height="14.4" rx="1.4"/><rect x="13.8" y="4.8" width="4" height="14.4" rx="1.4"/>',
  next: '<path d="M5.5 6.2v11.6c0 .8.9 1.2 1.5.8l7.4-5.8c.5-.4.5-1.2 0-1.6L7 5.4c-.6-.4-1.5 0-1.5.8z"/><rect x="16" y="5.6" width="2.8" height="12.8" rx="1.2"/>',
  prev: '<path d="M18.5 6.2v11.6c0 .8-.9 1.2-1.5.8l-7.4-5.8c-.5-.4-.5-1.2 0-1.6L17 5.4c.6-.4 1.5 0 1.5.8z"/><rect x="5.2" y="5.6" width="2.8" height="12.8" rx="1.2"/>',
  volume:
    '<path d="M4 9.6v4.8h3.4l4.4 3.6c.5.4 1.2 0 1.2-.6V6.6c0-.6-.7-1-1.2-.6L7.4 9.6z"/><path d="M16.2 9.2a4.2 4.2 0 0 1 0 5.6M18.6 6.8a7.6 7.6 0 0 1 0 10.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  mute: '<path d="M4 9.6v4.8h3.4l4.4 3.6c.5.4 1.2 0 1.2-.6V6.6c0-.6-.7-1-1.2-.6L7.4 9.6z"/><path d="M16.4 9.6l4.2 4.8M20.6 9.6l-4.2 4.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  music:
    '<path d="M9.2 17.4V6.8c0-.5.4-.9.8-1l7.4-1.7c.6-.1 1.1.3 1.1.9v10.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="17.6" r="2.4"/><circle cx="16.6" cy="15.6" r="2.4"/>',
  spark:
    '<path d="M12 3.2v17.6M3.2 12h17.6M5.8 5.8l12.4 12.4M18.2 5.8L5.8 18.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  clock:
    '<circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.4V12l3.2 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  sliders:
    '<path d="M4 7.5h9.5M18.5 7.5H20M4 16.5h1.5M10.5 16.5H20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16" cy="7.5" r="2.3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8" cy="16.5" r="2.3" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  pin: '<path d="M9 4.4h6l-.8 5.2 2.8 3.2H7l2.8-3.2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 12.8v6.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  check:
    '<path d="M5.5 12.8l4.2 4.2 8.8-9.4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  alert:
    '<path d="M12 6.4v7M12 17.4v.2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  calendar:
    '<rect x="4" y="5.4" width="16" height="14.6" rx="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 10h16M8.4 3.6v3.6M15.6 3.6v3.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="9" cy="14.4" r="1.2"/><circle cx="12.4" cy="14.4" r="1.2"/><circle cx="15.8" cy="14.4" r="1.2"/>',
  gear:
    '<circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 3.6v2.2M12 18.2v2.2M3.6 12h2.2M18.2 12h2.2M6.1 6.1l1.6 1.6M16.3 16.3l1.6 1.6M17.9 6.1l-1.6 1.6M7.7 16.3l-1.6 1.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  puzzle:
    '<rect x="4.5" y="4.5" width="6.4" height="6.4" rx="1.8"/><rect x="13.1" y="4.5" width="6.4" height="6.4" rx="1.8"/><rect x="4.5" y="13.1" width="6.4" height="6.4" rx="1.8"/><rect x="13.1" y="13.1" width="6.4" height="6.4" rx="1.8"/>',
};

/** SVG inline 1em (currentColor). Los módulos pueden añadir iconos con `registerIcon`. */
export function icon(name: string, size = 20): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICONS[name] ?? ICONS.puzzle;
  return svg;
}
export function registerIcon(name: string, svgInner: string): void {
  ICONS[name] = svgInner;
}

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

export function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m >= 60
    ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

/** Nombre corto de una ruta de Windows ("C:\\x\\app.exe" → "app"). */
export function shortName(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.[^.]+$/, "");
}
