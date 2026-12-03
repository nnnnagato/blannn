import type { ModuleDef } from "../core/module";

const pad = (n: number) => String(n).padStart(2, "0");

export const clock: ModuleDef = {
  id: "clock",
  name: { es: "Reloj", en: "Clock" },
  icon: "clock",
  order: 40,
  create({ h, lang }) {
    // Dígitos tipo "odómetro": cada uno es una columna 0-9 que se desplaza.
    const digit = () => {
      const col = h("div", { class: "od-col" }, ...Array.from({ length: 10 }, (_, i) => h("span", {}, String(i))));
      return { el: h("div", { class: "od" }, col), col };
    };
    const ds = [digit(), digit(), digit(), digit()];
    const big = h("div", { class: "clock-big" }, ds[0].el, ds[1].el, h("span", { class: "colon" }, ":"), ds[2].el, ds[3].el);
    const date = h("div", { class: "clock-date" });
    const dayFill = h("div", { class: "tide-fill" });
    const day = h("div", { class: "tide" }, dayFill);
    const dayLbl = h("div", { class: "clock-day" });
    const panel = h("div", { class: "clock" }, big, date, h("div", { class: "clock-bar" }, day, dayLbl));
    const compact = h("div", { class: "cv-clock" });

    let timer = 0;
    const update = () => {
      const d = new Date();
      const hh = pad(d.getHours());
      const mm = pad(d.getMinutes());
      [hh[0], hh[1], mm[0], mm[1]].forEach((c, i) => ds[i].col.style.setProperty("--d", c));
      compact.textContent = `${hh}:${mm}`;
      date.textContent = new Intl.DateTimeFormat(lang(), { weekday: "long", day: "numeric", month: "long" }).format(d);
      const frac = (d.getHours() * 60 + d.getMinutes()) / 1440;
      day.style.setProperty("--v", String(frac));
      dayLbl.textContent = `${Math.round(frac * 100)}%`;
      const next = 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds());
      timer = window.setTimeout(update, next + 50);
    };
    update();

    return {
      panel,
      compact,
      compactWidth: 84,
      priority: () => 0,
      dispose: () => clearTimeout(timer),
    };
  },
};
