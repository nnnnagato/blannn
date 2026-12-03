import { emblem } from "../core/emblem";
import type { ModuleDef } from "../core/module";

/**
 * Pestaña de la isla: atajo a la ventana de Ajustes (todo el detalle vive en `core/settings-window.ts`).
 */
export const settings: ModuleDef = {
  id: "settings",
  name: { es: "Ajustes", en: "Settings" },
  icon: "sliders",
  order: 999,
  core: true,
  create({ call, h, t }) {
    const e = emblem(54, { track: true });
    e.el.classList.add("on");
    const panel = h(
      "div",
      { class: "settings-launch" },
      e.el,
      h("b", { class: "brand-name" }, "blannn"),
      h("button", { class: "pill-btn", type: "button", onClick: () => void call("open_settings").catch(() => {}) }, t("settings.open")),
    );
    return { panel, priority: () => 0 };
  },
};
