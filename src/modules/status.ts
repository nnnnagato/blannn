import type { ModuleDef } from "../core/module";
import { registerIcon } from "../core/dom";

registerIcon("gauge", '<path d="M4.6 17.4a8.4 8.4 0 1 1 14.8 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 13.4l3.4-4.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="13.6" r="1.6"/>');
registerIcon("bolt", '<path d="M13.4 3.4L6.2 13.2h4.6l-.8 7.4 7.4-9.8h-4.6z"/>');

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
  create({ h, icon, call, config, island, lang }) {

    const time = h("div", { class: "st-time" });
    const date = h("div", { class: "st-date" });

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

    const panel = h("div", { class: "status" }, h("div", { class: "st-left" }, time, date), h("div", { class: "st-right" }, cpu.el, ram.el, bat));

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

    const unsub = config.subscribe(() => {
      paintTime();
    });
    paintTime();

    return {
      panel,
      priority: () => 0,
      onShow() {
        visible = true;
        paintTime();
        void tickStats();
        statsTimer = window.setInterval(() => void tickStats(), 2000);
        clockTimer = window.setInterval(paintTime, 15_000);
        island.refresh();
      },
      onHide() {
        visible = false;
        clearInterval(statsTimer);
        clearInterval(clockTimer);
      },
      dispose() {
        unsub();
        clearInterval(statsTimer);
        clearInterval(clockTimer);
      },
    };
  },
};
