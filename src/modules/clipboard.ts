import type { ModuleDef } from "../core/module";
import { registerIcon } from "../core/dom";

registerIcon(
      "clip",
      '<rect x="6" y="5" width="12" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9.5 5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1M9.5 11h5M9.5 15h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    );

interface Clip {
  id: number;
  text: string;
  pinned: boolean;
}

/**
 * Historial del portapapeles: lo último que copiaste (solo texto, solo en memoria).
 * Un clic lo vuelve a copiar y queda listo para Ctrl+V; el alfiler lo conserva.
 * Los textos de gestores de contraseñas se ignoran.
 */
export const clipboard: ModuleDef = {
  id: "clipboard",
  name: { es: "Portapapeles", en: "Clipboard" },
  icon: "clip",
  order: 14,
  create({ h, icon, call, t }) {
    const list = h("div", { class: "cb-list" });
    const empty = h("div", { class: "mx-empty on" }, t("clip.empty"));
    const clear = h("button", { class: "cb-clear", type: "button" }, t("clip.clear"));
    const panel = h("div", { class: "clipboard" }, h("div", { class: "ap-head" }, h("span", {}, t("clip.title")), clear), list, empty);

    let timer = 0;
    let last = "";
    const render = (items: Clip[]) => {
      const sig = JSON.stringify(items.map((c) => [c.id, c.pinned]));
      if (sig === last) return;
      last = sig;
      empty.classList.toggle("on", items.length === 0);
      list.replaceChildren(
        ...items.map((c) => {
          const text = h("span", { class: "cb-text" }, c.text.replace(/\s+/g, " ").trim().slice(0, 140));
          const pin = h("button", { class: "cb-act" + (c.pinned ? " on" : ""), type: "button", title: t("launcher.pin") }, icon("pin", 14));
          const del = h("button", { class: "cb-act", type: "button", title: t("clip.delete") }, "×");
          const row = h("div", { class: "cb-row" }, text, pin, del);
          row.addEventListener("click", () => {
            void call("clipboard_use", { id: c.id }).then(() => {
              row.classList.add("done");
              window.setTimeout(() => row.classList.remove("done"), 900);
            });
          });
          pin.addEventListener("click", (e) => {
            e.stopPropagation();
            void call("clipboard_pin", { id: c.id }).then(tick);
          });
          del.addEventListener("click", (e) => {
            e.stopPropagation();
            void call("clipboard_remove", { id: c.id }).then(tick);
          });
          return row;
        }),
      );
    };
    const tick = async () => {
      try {
        render(await call<Clip[]>("clipboard_list"));
      } catch {
        /* sin backend */
      }
    };
    clear.addEventListener("click", () => void call("clipboard_clear").then(tick));

    return {
      panel,
      priority: () => 0,
      onShow() {
        void tick();
        timer = window.setInterval(() => void tick(), 1500);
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
