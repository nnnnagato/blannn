import type { ModuleDef } from "../core/module";
import { slider, glassButton } from "../ui/controls";

export const volume: ModuleDef = {
  id: "volume",
  name: { es: "Volumen", en: "Volume" },
  icon: "volume",
  order: 20,
  create({ h, icon, volume: vol, island, t }) {
    const muteBtn = glassButton("volume", t("volume.name"), () => void vol.toggleMute(), "big");
    const pct = h("div", { class: "vol-pct" }, "0");
    const sl = slider({
      value: vol.state.level,
      label: t("volume.name"),
      hold: (on) => island.hold(on),
      onInput: (v) => vol.setLevel(v),
      class: "sl-big",
    });
    const hint = h("div", { class: "vol-hint" });
    const panel = h("div", { class: "volume" }, h("div", { class: "vol-row" }, muteBtn, sl.el, pct), hint);

    // Vista compacta efímera (al girar la rueda).
    const cIcon = h("span", { class: "cv-ico" });
    const cFill = h("div", { class: "tide-fill" });
    const cBar = h("div", { class: "tide mini" }, cFill);
    const cPct = h("span", { class: "cv-pct" }, "0");
    const compact = h("div", { class: "cv-volume" }, cIcon, cBar, cPct);

    const paint = () => {
      const s = vol.state;
      const p = Math.round(s.level * 100);
      sl.set(s.muted ? 0 : s.level);
      pct.textContent = s.muted ? "—" : String(p);
      cPct.textContent = s.muted ? "—" : String(p);
      const frac = s.muted ? 0 : s.level;
      cBar.style.setProperty("--v", String(frac));
      const name = s.muted || s.level === 0 ? "mute" : "volume";
      muteBtn.replaceChildren(icon(name, 22));
      cIcon.replaceChildren(icon(name, 16));
      hint.textContent = s.muted ? t("volume.muted") : "";
    };
    const unsub = vol.subscribe(paint);
    paint();

    const bump = async (steps: number) => {
      if (!vol.loaded) await vol.refresh();
      vol.setLevel(vol.state.level + steps * 0.02);
    };
    let until = 0;
    let timer = 0;
    let acc = 0;
    return {
      panel,
      compact,
      compactWidth: 188,
      priority: () => (performance.now() < until ? 60 : 0),
      onShow: () => void vol.refresh(),
      onCompactWheel(dy) {
        // Acumula para soportar ruedas de alta resolución; 2 % por "clic".
        acc += dy;
        const steps = Math.trunc(acc / -60);
        if (steps !== 0) {
          acc -= steps * -60;
          void bump(steps);
        }
        until = performance.now() + 1600;
        island.refresh();
        clearTimeout(timer);
        timer = window.setTimeout(() => island.refresh(), 1650);
        return true;
      },
      dispose() {
        unsub();
        clearTimeout(timer);
      },
    };
  },
};
