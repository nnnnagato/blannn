import type { ModuleDef } from "../core/module";

const PRESETS = [5, 15, 25, 50];
const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (s: number) => `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;

/** Calendario mensual + temporizador Pomodoro (estilo Bloom). */
export const calendar: ModuleDef = {
  id: "calendar",
  name: { es: "Calendario", en: "Calendar" },
  icon: "calendar",
  order: 35,
  create({ h, icon, island, lang, t }) {
    let view = new Date();
    view.setDate(1);
    const mondayFirst = () => lang() === "es";

    // ───────── calendario ─────────
    const title = h("b", { class: "cal-title" });
    const prev = h("button", { class: "cal-nav", type: "button", "aria-label": "‹" }, "‹");
    const next = h("button", { class: "cal-nav", type: "button", "aria-label": "›" }, "›");
    const dows = h("div", { class: "cal-dows" });
    const grid = h("div", { class: "cal-grid" });
    const cal = h("div", { class: "cal" }, h("div", { class: "cal-head" }, title, h("span", { class: "cal-navs" }, prev, next)), dows, grid);

    const paint = () => {
      const loc = lang();
      title.textContent = new Intl.DateTimeFormat(loc, { month: "long", year: "numeric" }).format(view);
      const base = mondayFirst() ? 1 : 0;
      dows.replaceChildren(
        ...Array.from({ length: 7 }, (_, i) => {
          const d = new Date(2024, 0, 7 + ((i + base) % 7)); // 7-ene-2024 fue domingo
          return h("span", {}, new Intl.DateTimeFormat(loc, { weekday: "narrow" }).format(d));
        }),
      );
      const first = new Date(view.getFullYear(), view.getMonth(), 1);
      const lead = (first.getDay() - base + 7) % 7;
      const start = new Date(first.getFullYear(), first.getMonth(), 1 - lead);
      const today = new Date();
      const cells: HTMLElement[] = [];
      for (let i = 0; i < 42; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        const isToday = d.toDateString() === today.toDateString();
        const out = d.getMonth() !== view.getMonth();
        cells.push(h("span", { class: `cal-d${out ? " out" : ""}${isToday ? " today" : ""}` }, String(d.getDate())));
      }
      grid.replaceChildren(...cells);
    };
    const shift = (n: number) => {
      view = new Date(view.getFullYear(), view.getMonth() + n, 1);
      paint();
    };
    prev.addEventListener("click", () => shift(-1));
    next.addEventListener("click", () => shift(1));
    title.addEventListener("click", () => {
      view = new Date();
      view.setDate(1);
      paint();
    });

    // ───────── pomodoro ─────────
    let total = 25 * 60;
    let left = total;
    let running = false;
    let timer = 0;
    const clockEl = h("div", { class: "pomo-time" }, fmt(left));
    const ring = h("div", { class: "pomo-bar" }, h("i"));
    const startBtn = h("button", { class: "pomo-btn primary", type: "button" }, t("calendar.start"));
    const resetBtn = h("button", { class: "pomo-btn", type: "button" }, t("calendar.reset"));
    const presets = PRESETS.map((m) => {
      const b = h("button", { class: "pomo-preset", type: "button" }, `${m}m`);
      b.addEventListener("click", () => {
        stop();
        total = left = m * 60;
        draw();
      });
      return b;
    });
    const pomo = h("div", { class: "pomo" }, clockEl, ring, h("div", { class: "pomo-ctl" }, startBtn, resetBtn), h("div", { class: "pomo-presets" }, ...presets));
    const compact = h("div", { class: "cv-pomo" }, icon("clock", 14), h("span", {}));

    const draw = () => {
      clockEl.textContent = fmt(left);
      (compact.lastElementChild as HTMLElement).textContent = fmt(left);
      (ring.firstElementChild as HTMLElement).style.width = `${(1 - left / total) * 100}%`;
      startBtn.textContent = running ? t("calendar.pause") : t("calendar.start");
      pomo.classList.toggle("running", running);
      presets.forEach((b, i) => b.classList.toggle("on", PRESETS[i] * 60 === total));
    };
    const stop = () => {
      running = false;
      clearInterval(timer);
      timer = 0;
      draw();
      island.refresh();
    };
    const tick = () => {
      left -= 1;
      if (left <= 0) {
        left = total;
        stop();
        island.peek("calendar", 6000);
        return;
      }
      draw();
    };
    startBtn.addEventListener("click", () => {
      if (running) return stop();
      running = true;
      timer = window.setInterval(tick, 1000); // solo existe mientras corre el temporizador
      draw();
      island.refresh();
    });
    resetBtn.addEventListener("click", () => {
      stop();
      left = total;
      draw();
    });

    paint();
    draw();
    const panel = h("div", { class: "calendar" }, cal, pomo);
    return {
      panel,
      compact,
      compactWidth: 96,
      priority: () => (running ? 4 : 0),
      onShow: paint,
      dispose: () => clearInterval(timer),
    };
  },
};
