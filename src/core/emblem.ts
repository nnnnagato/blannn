/**
 * Emblema de blannn: un orbe de puntos de 1 bit cuya superficie se mueve como una tela.
 *
 * El motor sigue el diseño del componente "Ripple" de Fabric Kit (fabrickit.org): una esfera de
 * puntos iguales, encendidos o apagados según un patrón ordenado 8x8; un pliegue recorre la
 * superficie, los puntos se agrupan en él y se separan detrás, y el pliegue recibe la luz por un
 * lado y cae en sombra por el otro. Dos ojos de píldora le dan carácter a blannn.
 * Se dibuja en un canvas 2D (sin WebGL) a ~30 fps y solo mientras es visible.
 */
import { h } from "./dom";

export type OrbState = "idle" | "search" | "think" | "done" | "error";
type Mode = "idle" | "searching" | "thinking" | "done" | "error";

export interface Orb {
  el: HTMLElement;
  setState(s: OrbState): void;
  dispose: () => void;
}

const MODES: Record<Mode, { fold: number; chase: number; sweep: number; red: number; spin: number; pace: number }> = {
  idle: { fold: 0.55, chase: 0, sweep: 0, red: 0, spin: 0.16, pace: 0.35 },
  thinking: { fold: 1, chase: 1, sweep: 0, red: 0, spin: 0.26, pace: 0.85 },
  searching: { fold: 0.9, chase: 0, sweep: 1, red: 0, spin: 0.14, pace: 0.6 },
  done: { fold: 0, chase: 0, sweep: 0, red: 0, spin: 0.05, pace: 0.3 },
  error: { fold: 0, chase: 0, sweep: 0, red: 1, spin: 0.03, pace: 0.3 },
};
const MODE_OF: Record<OrbState, Mode> = { idle: "idle", search: "searching", think: "thinking", done: "done", error: "error" };

const RADIUS = 0.43;
const ANGLE = 0.55;
const dotsFor = (size: number) => Math.round(size <= 32 ? size * size * 1.6 : Math.min(6400, size * size * (size <= 64 ? 0.6 : 0.42)));

const BAYER = (() => {
  const b = [0, 2, 3, 1];
  const out = new Float32Array(64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let s = 1; s <= 4; s <<= 1) v = v * 4 + b[(((y / s) & 1) << 1) | ((x / s) & 1)];
      out[y * 8 + x] = (v + 0.5) / 64;
    }
  return out;
})();

interface Dot {
  x: number;
  y: number;
  z: number;
  th: number;
}

const sphere = (n: number): Dot[] => {
  const out: Dot[] = [];
  const cols = Math.round(Math.sqrt(n) * 2);
  const rows = Math.round(Math.sqrt(n));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.399963;
    const x = r * Math.cos(a);
    const z = r * Math.sin(a);
    const u = Math.floor((Math.atan2(z, x) / (2 * Math.PI) + 0.5) * cols);
    const v = Math.floor((Math.asin(y) / Math.PI + 0.5) * rows);
    out.push({ x, y, z, th: 0.03 + 0.94 * BAYER[(v & 7) * 8 + (u & 7)] });
  }
  return out;
};

// La luz: arriba a la izquierda y de frente.
const L = (() => {
  const v = [-0.4, -0.45, 0.8];
  const l = Math.hypot(v[0], v[1], v[2]);
  return v.map((x) => x / l);
})();

const rgbOf = (s: string): number[] => {
  const m = s.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map(Number) : [224, 224, 224];
};

export interface RippleFrame {
  t: number;
  spin: number;
  run: number;
  p: (typeof MODES)[Mode];
  ink: number[];
  danger: number[];
  look: [number, number];
  blink: number;
  joy: number;
}

/** Dibuja un fotograma del orbe en un contexto cuadrado de `size` px (CSS) con `dpr`. */
export function drawOrb(g: CanvasRenderingContext2D, size: number, dpr: number, dots: Dot[], dotR: number, f: RippleFrame): void {
  const { p, t } = f;
  const kr = Math.min(1, Math.max(0, p.red));
  const col = f.ink.map((v, i) => Math.round(v + (f.danger[i] - v) * kr)).join(",");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, size, size);
  const c = size / 2;
  const R = size * RADIUS;
  const cs = Math.cos(f.spin);
  const sn = Math.sin(f.spin);
  const tc = Math.cos(0.4);
  const ts = Math.sin(0.4);
  const ax = Math.cos(ANGLE);
  const ay = Math.sin(ANGLE);
  const across = (s: number) => (((s % 3.2) + 3.2) % 3.2) - 1.6;
  const travel = 1 - p.sweep;
  const creases: [number, number, number][] = [[across(f.run) * travel + Math.sin(t * 1.3) * 0.85 * p.sweep, p.fold, 0.2 - 0.06 * p.sweep]];
  if (p.chase > 0.01) creases.push([across(f.run + 1.6), p.fold * p.chase * 0.85, 0.17]);
  const on = new Path2D();
  const off = new Path2D();
  for (const d of dots) {
    const x1 = d.x * cs + d.z * sn;
    const z1 = -d.x * sn + d.z * cs;
    let y2 = d.y * tc - z1 * ts;
    let x2 = x1;
    const z2 = d.y * ts + z1 * tc;
    if (z2 < 0.02) continue;
    let lift = 0;
    let slope = 0;
    let pull = 0;
    const ac = x2 * ax + y2 * ay;
    for (const [c0, depth, width] of creases) {
      if (depth < 0.01) continue;
      const along = -x2 * ay + y2 * ax;
      const dd = (ac - c0 - 0.08 * Math.sin(along * 3.2 + t * 0.9)) / width;
      const bump = Math.exp(-dd * dd);
      lift += depth * 0.07 * bump;
      slope += depth * -2 * dd * bump * 0.9;
      pull += depth * -dd * bump * width * 0.35;
    }
    x2 += ax * pull;
    y2 += ay * pull;
    const k = 1 + lift;
    let nx = x2 - ax * slope * 1.3;
    let ny = y2 - ay * slope * 1.3;
    let nz = z2;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    let lit = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    lit *= 0.45 + 0.55 * Math.pow(z2, 0.7);
    lit = Math.min(0.98, lit * 1.02 + lift * 1.2);
    const px = c + x2 * R * k;
    const py = c + y2 * R * k;
    const to = lit > d.th ? on : off;
    to.moveTo(px + dotR, py);
    to.arc(px, py, dotR, 0, 6.2832);
  }
  g.fillStyle = `rgba(${col},${size <= 32 ? 0.08 : 0.13})`;
  g.fill(off);
  g.fillStyle = `rgba(${col},0.82)`;
  g.fill(on);

  // Ojos: se vacía un hueco limpio y se dibujan dos píldoras verticales (parpadean y miran al cursor).
  const ex = f.look[0] * R * 0.07;
  const ey = f.look[1] * R * 0.06;
  const eh = R * 0.2 * Math.max(0.12, f.blink);
  const ew = R * 0.075;
  const gap = R * 0.3;
  const cy = c - R * 0.02 + ey;
  g.globalCompositeOperation = "destination-out";
  for (const s of [-1, 1]) {
    g.beginPath();
    g.roundRect(c + s * gap + ex - ew * 1.9, cy - eh - ew * 1.2, ew * 3.8, eh * 2 + ew * 2.4, ew * 1.9);
    g.fill();
  }
  g.globalCompositeOperation = "source-over";
  g.fillStyle = `rgb(${col})`;
  for (const s of [-1, 1]) {
    g.beginPath();
    g.roundRect(c + s * gap + ex - ew, cy - eh, ew * 2, eh * 2, ew);
    g.fill();
  }
  if (f.joy > 0.02) {
    g.globalAlpha = f.joy;
    g.strokeStyle = `rgb(${col})`;
    g.lineWidth = Math.max(1.1, size * 0.03);
    g.lineCap = "round";
    g.beginPath();
    g.arc(c + ex, c + R * 0.32 + ey, R * 0.2, 0.2 * Math.PI, 0.8 * Math.PI);
    g.stroke();
    g.globalAlpha = 1;
  }
}

export function emblem(size = 32, opts: { track?: boolean; color?: string } = {}): Orb {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const cv = document.createElement("canvas");
  cv.width = cv.height = Math.round(size * dpr);
  cv.style.width = cv.style.height = `${size}px`;
  cv.setAttribute("aria-hidden", "true");
  const el = h("span", { class: "emblem", style: `width:${size}px;height:${size}px` });
  el.append(cv);
  const g = cv.getContext("2d")!;
  const dots = sphere(dotsFor(size));
  const spacing = size * RADIUS * Math.sqrt((4 * Math.PI) / dots.length);
  const dotR = Math.max(0.45 / dpr, spacing * 0.27);

  let mode: Mode = "idle";
  let base: Mode = "idle";
  let stateAt = performance.now();
  const p = { ...MODES.idle };
  let spin = 0.4;
  let run = 0.6;
  let t = Math.random() * 10;
  let raf = 0;
  let last = 0;
  let ink: number[] | null = opts.color ? rgbOf(opts.color) : null;
  let inkAt = 0;
  let nextBlink = performance.now() + 2200;
  let blinkAt = -1e9;
  let goal: [number, number] = [0, 0];
  const look: [number, number] = [0, 0];

  const draw = (now: number, dt: number) => {
    if (!opts.color && el.isConnected && (!ink || now - inkAt > 1500)) {
      ink = rgbOf(getComputedStyle(cv).color);
      inkAt = now;
    }
    if (mode === "done" && now - stateAt > 1800) {
      mode = base;
      stateAt = now;
    }
    t += dt;
    const k = 1 - Math.exp(-dt * 3);
    const gl = MODES[mode];
    (Object.keys(gl) as (keyof typeof gl)[]).forEach((key) => (p[key] += (gl[key] - p[key]) * k));
    spin += dt * p.spin;
    run += dt * p.pace;
    look[0] += (goal[0] - look[0]) * 0.12;
    look[1] += (goal[1] - look[1]) * 0.12;
    if (now > nextBlink) {
      blinkAt = now;
      nextBlink = now + 2400 + Math.random() * 3200;
    }
    const bt = (now - blinkAt) / 170;
    const blink = bt < 1 ? Math.abs(Math.cos(bt * Math.PI)) * 0.88 + 0.12 : 1;
    const dn = now - stateAt;
    const joy = mode === "done" ? Math.min(1, dn / 200) * (1 - Math.max(0, (dn - 1500) / 300)) : 0;
    drawOrb(g, size, dpr, dots, dotR, { t, spin, run, p, ink: ink ?? [136, 136, 136], danger: [229, 72, 77], look, blink, joy });
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (now - last < 33) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!el.getClientRects().length) return;
    draw(now, dt);
  };
  const sync = () => {
    if (!document.hidden && !raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    if (document.hidden && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };
  document.addEventListener("visibilitychange", sync);
  const onMove = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    const m = Math.min(1, d / 220);
    goal = [(dx / d) * m, (dy / d) * m];
  };
  if (opts.track) window.addEventListener("pointermove", onMove, { passive: true });

  draw(performance.now(), 0);
  sync();
  return {
    el,
    setState(s) {
      const m = MODE_OF[s];
      if (m !== "done") base = m;
      if (m === mode) return;
      mode = m;
      stateAt = performance.now();
    },
    dispose: () => {
      cancelAnimationFrame(raf);
      raf = 0;
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pointermove", onMove);
    },
  };
}
