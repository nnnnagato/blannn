import type { ModuleDef } from "../core/module";
import { fetchWeather, describe, type WeatherNow } from "../core/weather";

interface Stats {
  cpu: number;
  ram: number;
  battery: { pct: number; charging: boolean } | null;
}

export const status: ModuleDef = {
  id: "status",
  name: { es: "Estado", en: "Status" },
  icon: "gauge",
  order: 45,
  create({ h, icon, registerIcon, call, config, island, lang, t }) {
    registerIcon("gauge", '<path d="M4.6 17.4a8.4 8.4 0 1 1 14.8 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 13.4l3.4-4.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="13.6" r="1.6"/>');
    registerIcon("bolt", '<path d="M13.4 3.4L6.2 13.2h4.6l-.8 7.4 7.4-9.8h-4.6z"/>');
    registerIcon("sun", '<circle cx="12" cy="12" r="4.2"/><path d="M12 3.4v2.2M12 18.4v2.2M3.4 12h2.2M18.4 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M6 18l1.6-1.6M16.4 7.6L18 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>');
    registerIcon("cloud", '<path d="M7.4 18.2h9.2a4 4 0 0 0 .5-8 5.6 5.6 0 0 0-10.7 1.6 3.3 3.3 0 0 0 1 6.4z"/>');
    registerIcon("rain", '<path d="M7.4 14.6h9.2a3.6 3.6 0 0 0 .5-7.2 5.4 5.4 0 0 0-10.3 1.5 3 3 0 0 0 .6 5.7z"/><path d="M8.6 17.4l-.8 2.4M12.4 17.4l-.8 2.4M16.2 17.4l-.8 2.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>');

    const time = h("div", { class: "st-time" });
    const date = h("div", { class: "st-date" });
    const wIcon = h("span", { class: "st-wico" });
    const wTemp = h("span", { class: "st-wtemp" });
    const wText = h("span", { class: "st-wtext" });
    const setBtn = h("button", { class: "st-cfg", type: "button", onClick: () => void call("open_settings").catch(() => {}) }, t("status.setcity"));
    const weather = h("div", { class: "st-weather" }, wIcon, h("div", { class: "st-wcol" }, wTemp, wText), setBtn);

    const meter = (label: string) => {
      const fill = h("div", { class: "tide-fill" });
      const val = h("span", { class: "st-mv" }, "–");
      const bar = h("div", { class: "tide" }, fill);
      return { el: h("div", { class: "st-meter" }, h("span", { class: "st-ml" }, label), bar, val), bar, val };
    };
    const cpu = meter("CPU");
    const ram = meter("RAM");
    const batVal = h("span", { class: "st-mv" }, "–");
    const batBar = h("div", { class: "tide" }, h("div", { class: "tide-fill" }));
    const bat = h("div", { class: "st-meter" }, h("span", { class: "st-ml" }, icon("bolt", 13)), batBar, batVal);
    bat.style.display = "none";

    const panel = h("div", { class: "status" }, h("div", { class: "st-left" }, time, date, weather), h("div", { class: "st-right" }, cpu.el, ram.el, bat));

    const paintTime = () => {
      const d = new Date();
      const h12 = config.value.time_format === "12";
      time.textContent = new Intl.DateTimeFormat(lang(), { hour: "2-digit", minute: "2-digit", hour12: h12 }).format(d);
      date.textContent = new Intl.DateTimeFormat(lang(), { weekday: "long", day: "numeric", month: "long" }).format(d);
    };
    const setMeter = (m: { bar: HTMLElement; val: HTMLElement }, v: number) => {
      m.bar.style.setProperty("--v", String(Math.min(1, Math.max(0, v))));
      m.val.textContent = `${Math.round(v * 100)}%`;
    };

    let visible = false;
    let busy = false;
    let statsTimer = 0;
    let clockTimer = 0;
    const tickStats = async () => {
      if (!visible || busy) return;
      busy = true;
      try {
        const s = await call<Stats>("sys_stats");
        setMeter(cpu, s.cpu);
        setMeter(ram, s.ram);
        if (s.battery) {
          bat.style.display = "";
          setMeter({ bar: batBar, val: batVal }, s.battery.pct / 100);
          batVal.textContent = `${s.battery.pct}%${s.battery.charging ? " ⚡" : ""}`;
        } else bat.style.display = "none";
      } catch {
        /* sin backend */
      } finally {
        busy = false;
      }
    };

    let wTimer = 0;
    const loadWeather = async () => {
      const w = config.value.weather;
      const has = !!w && w.name !== "";
      setBtn.style.display = has ? "none" : "";
      wIcon.replaceChildren();
      if (!has) {
        wTemp.textContent = "";
        wText.textContent = t("status.nocity");
        return;
      }
      try {
        const n: WeatherNow = await fetchWeather(w.lat, w.lon, w.unit);
        const d = describe(n.code, lang() === "es");
        wIcon.replaceChildren(icon(d.icon, 26));
        wTemp.textContent = `${Math.round(n.temp)}°${w.unit === "f" ? "F" : "C"}`;
        wText.textContent = `${w.name} · ${d.text}`;
      } catch {
        wTemp.textContent = "";
        wText.textContent = t("status.noweather");
      }
    };

    const unsub = config.subscribe(() => {
      paintTime();
      void loadWeather();
    });
    paintTime();

    return {
      panel,
      priority: () => 0,
      onShow() {
        visible = true;
        paintTime();
        void loadWeather();
        void tickStats();
        statsTimer = window.setInterval(() => void tickStats(), 2000);
        clockTimer = window.setInterval(paintTime, 15_000);
        wTimer = window.setInterval(() => void loadWeather(), 15 * 60_000);
        island.refresh();
      },
      onHide() {
        visible = false;
        clearInterval(statsTimer);
        clearInterval(clockTimer);
        clearInterval(wTimer);
      },
      dispose() {
        unsub();
        clearInterval(statsTimer);
        clearInterval(clockTimer);
        clearInterval(wTimer);
      },
    };
  },
};
