import type { ModuleDef } from "../core/module";

interface Wireless {
  id: string;
  name: string;
  kind: "audio" | "mouse" | "keyboard" | "gamepad" | "other";
  battery: number;
  connected: boolean | null;
}

export const devices: ModuleDef = {
  id: "devices",
  name: { es: "Dispositivos", en: "Devices" },
  icon: "battery",
  order: 28,
  create({ h, icon, registerIcon, call, t }) {
    registerIcon("battery", '<rect x="3" y="8" width="16" height="9" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M21 11v3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="5.2" y="10.2" width="7" height="4.6" rx="1" />');
    registerIcon("headphones", '<path d="M4.6 14v-2a7.4 7.4 0 0 1 14.8 0v2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="3.4" y="13.4" width="4" height="6.2" rx="1.8"/><rect x="16.6" y="13.4" width="4" height="6.2" rx="1.8"/>');
    registerIcon("mouse", '<rect x="6.6" y="3.4" width="10.8" height="17.2" rx="5.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.4v3.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>');
    registerIcon("keyboard", '<rect x="2.8" y="6.4" width="18.4" height="11.2" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6.6 10.4h.1M10 10.4h.1M13.4 10.4h.1M16.8 10.4h.1M7.8 14h8.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>');
    registerIcon("gamepad", '<path d="M7.6 8h8.8a4.2 4.2 0 0 1 4.1 3.4l.6 3.2a2.6 2.6 0 0 1-4.4 2.2L15 15.4H9l-1.7 1.4a2.6 2.6 0 0 1-4.4-2.2l.6-3.2A4.2 4.2 0 0 1 7.6 8z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 10.6v2.8M6.6 12h2.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>');
    registerIcon("bt", '<path d="M7 7.6l10 8.8-5 4.2V3.4l5 4.2L7 16.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>');

    const list = h("div", { class: "dv-list" });
    const empty = h("div", { class: "dv-empty on" }, t("devices.empty"));
    const panel = h("div", { class: "devices" }, list, empty);

    const iconFor = (k: Wireless["kind"]) => (k === "audio" ? "headphones" : k === "other" ? "bt" : k);

    const paint = (items: Wireless[]) => {
      list.replaceChildren(
        ...items.map((d) => {
          const pct = Math.max(0, Math.min(100, d.battery));
          const fill = h("div", { class: "tide-fill" });
          const bar = h("div", { class: "tide mini" + (pct <= 20 ? " low" : "") }, fill);
          bar.style.setProperty("--v", String(pct / 100));
          return h(
            "div",
            { class: "dv-row" + (d.connected === false ? " off" : "") },
            h("span", { class: "dv-ico" }, icon(iconFor(d.kind), 18)),
            h("span", { class: "dv-name" }, d.name),
            bar,
            h("span", { class: "dv-pct" }, `${pct}%`),
          );
        }),
      );
      empty.classList.toggle("on", items.length === 0);
    };

    let timer = 0;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        paint(await call<Wireless[]>("wireless_devices"));
      } catch {
        /* sin backend */
      } finally {
        busy = false;
      }
    };

    return {
      panel,
      priority: () => 0,
      onShow() {
        void tick();
        timer = window.setInterval(() => void tick(), 30000);
      },
      onHide() {
        clearInterval(timer);
      },
      dispose() {
        clearInterval(timer);
      },
    };
  },
};
