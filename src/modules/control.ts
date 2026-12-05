import type { ModuleDef } from "../core/module";
import { slider } from "../ui/controls";
import { registerIcon } from "../core/dom";

registerIcon("toggles", '<rect x="3.4" y="5.4" width="17.2" height="5.2" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="16.8" cy="8" r="1.7"/><rect x="3.4" y="13.4" width="17.2" height="5.2" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="7.2" cy="16" r="1.7"/>');
registerIcon("wifi", '<path d="M3.6 9.4a12.4 12.4 0 0 1 16.8 0M6.6 12.6a8 8 0 0 1 10.8 0M9.6 15.8a3.6 3.6 0 0 1 4.8 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="19" r="1.5"/>');
registerIcon("bluetooth", '<path d="M7 7.6l10 8.8-5 4V3.6l5 4-10 8.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>');
registerIcon("notch", '<rect x="3.4" y="4" width="17.2" height="16" rx="3.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.6 4v1.6a1.6 1.6 0 0 0 1.6 1.6h3.6a1.6 1.6 0 0 0 1.6-1.6V4" fill="currentColor"/>');
registerIcon("dock", '<rect x="3.4" y="5" width="17.2" height="11" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="7" y="18.4" width="10" height="2" rx="1"/>');
registerIcon("brightness", '<circle cx="12" cy="12" r="3.6"/><path d="M12 3.6v2M12 18.4v2M3.6 12h2M18.4 12h2M6 6l1.4 1.4M16.6 16.6L18 18M6 18l1.4-1.4M16.6 7.4L18 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>');

interface Radios {
  wifi: boolean | null;
  bluetooth: boolean | null;
}

export const control: ModuleDef = {
  id: "control",
  name: { es: "Control", en: "Control" },
  icon: "toggles",
  order: 25,
  create({ h, icon, call, config, island, volume: vol, t }) {

    const tile = (ico: string, label: string, onClick: () => void) => {
      const el = h("button", { class: "ctl-tile", type: "button", onClick }, h("span", { class: "ctl-ico" }, icon(ico, 20)), h("span", { class: "ctl-lbl" }, label));
      return {
        el,
        set(on: boolean | null) {
          el.classList.toggle("on", on === true);
          el.classList.toggle("na", on === null);
          el.setAttribute("aria-pressed", String(on === true));
        },
      };
    };

    let radios: Radios = { wifi: null, bluetooth: null };
    const toggleRadio = async (kind: "wifi" | "bluetooth") => {
      const cur = radios[kind];
      if (cur === null) return;
      radios = { ...radios, [kind]: !cur };
      paint();
      try {
        radios = await call<Radios>("radio_set", { kind, on: !cur });
      } catch {
        radios = { ...radios, [kind]: cur };
      }
      paint();
    };

    const wifi = tile("wifi", "Wi‑Fi", () => void toggleRadio("wifi"));
    const bt = tile("bluetooth", "Bluetooth", () => void toggleRadio("bluetooth"));
    const notch = tile("notch", t("control.notch"), () => void config.set({ island: { notch: !config.value.island.notch } }));
    const dock = tile("dock", t("control.dock"), () => void config.set({ dock: { enabled: !config.value.dock.enabled } }));

    const volIco = h("span", { class: "ctl-sico" });
    const volSl = slider({ value: vol.state.level, label: t("volume.name"), hold: (on) => island.hold(on), onInput: (v) => vol.setLevel(v), class: "sl-big" });
    const briIco = h("span", { class: "ctl-sico" }, icon("brightness", 18));
    let briTimer = 0;
    let briLast = -1;
    const briSl = slider({
      value: 0.7,
      label: t("control.brightness"),
      hold: (on) => island.hold(on),
      onInput: (v) => {
        briLast = Math.round(v * 100);
        if (briTimer) return;
        briTimer = window.setTimeout(() => {
          briTimer = 0;
          void call("brightness_set", { percent: briLast }).catch(() => {});
        }, 80);
      },
      onCommit: (v) => void call("brightness_set", { percent: Math.round(v * 100) }).catch(() => {}),
      class: "sl-big",
    });
    const briRow = h("div", { class: "ctl-slrow" }, briIco, briSl.el);
    const briNa = h("div", { class: "ctl-na" }, t("control.nobri"));

    const panel = h(
      "div",
      { class: "control" },
      h("div", { class: "ctl-tiles" }, wifi.el, bt.el, notch.el, dock.el),
      h("div", { class: "ctl-slrow" }, volIco, volSl.el),
      briRow,
      briNa,
    );

    const paint = () => {
      wifi.set(radios.wifi);
      bt.set(radios.bluetooth);
      notch.set(config.value.island.notch);
      dock.set(config.value.dock.enabled);
      volSl.set(vol.state.muted ? 0 : vol.state.level);
      volIco.replaceChildren(icon(vol.state.muted || vol.state.level === 0 ? "mute" : "volume", 18));
    };
    const unsubV = vol.subscribe(paint);
    const unsubC = config.subscribe(paint);
    paint();

    briRow.style.display = "none";
    return {
      panel,
      priority: () => 0,
      async onShow() {
        void vol.refresh();
        try {
          radios = await call<Radios>("radios_get");
        } catch {
          /* sin backend */
        }
        paint();
        try {
          const b = await call<number | null>("brightness_get");
          briRow.style.display = b === null ? "none" : "";
          briNa.style.display = b === null ? "" : "none";
          if (b !== null) briSl.set(b / 100);
        } catch {
          briRow.style.display = "none";
        }
      },
      dispose() {
        unsubV();
        unsubC();
        clearTimeout(briTimer);
      },
    };
  },
};
