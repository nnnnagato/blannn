import type { ModuleDef } from "../core/module";
import { focusField } from "../core/textfocus";
import { registerIcon } from "../core/dom";

registerIcon(
      "search",
      '<circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15 15l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    );

interface Entry {
  name: string;
  path: string;
  lnk: string;
}

/**
 * Lanzador: escribes unas letras y abres cualquier programa del menú Inicio sin salir de lo que
 * haces. Enter abre el primero; las flechas eligen; el alfiler ancla la app en la barra.
 * El índice se crea al primer uso y vive en memoria.
 */
export const launcher: ModuleDef = {
  id: "launcher",
  name: { es: "Lanzador", en: "Launcher" },
  icon: "search",
  order: 12,
  create({ h, icon, call, config, island, t }) {
    const input = h("input", { class: "lc-input", type: "text", placeholder: t("launcher.ph"), maxlength: "80", spellcheck: "false", autocomplete: "off" }) as HTMLInputElement;
    const list = h("div", { class: "lc-list" });
    const hint = h("div", { class: "lc-hint" }, t("launcher.hint"));
    const panel = h("div", { class: "launcher" }, h("div", { class: "lc-bar" }, icon("search", 16), input), list, hint);

    let hits: Entry[] = [];
    let sel = 0;
    let seq = 0;
    const icons = new Map<string, string>();

    const pinned = (e: Entry) => config.value.dock.pinned.some((p) => p.path.toLowerCase() === e.path.toLowerCase());
    const paint = () => {
      list.replaceChildren(
        ...hits.map((e, i) => {
          const ico = h("span", { class: "mx-ico" }, e.name.slice(0, 1).toUpperCase());
          const url = icons.get(e.path);
          if (url) {
            const img = document.createElement("img");
            img.src = url;
            img.alt = "";
            img.draggable = false;
            ico.replaceChildren(img);
          }
          const done = pinned(e);
          const pin = h("button", { class: "lc-pin" + (done ? " on" : ""), type: "button", "aria-label": t("launcher.pin") }, icon(done ? "check" : "pin", 13), h("span", {}, done ? t("launcher.pinned") : t("launcher.pin")));
          pin.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (pinned(e)) return;
            // Respuesta inmediata: el botón cambia al instante; la configuración se guarda por detrás.
            pin.classList.add("on");
            pin.replaceChildren(icon("check", 13), h("span", {}, t("launcher.pinned")));
            void config.set({ dock: { pinned: [...config.value.dock.pinned, { name: e.name, path: e.path, args: "" }] } });
          });
          const row = h("div", { class: "lc-row" + (i === sel ? " on" : "") }, ico, h("span", { class: "lc-name" }, e.name), pin);
          row.addEventListener("click", () => open(e));
          row.addEventListener("pointermove", () => {
            if (sel !== i) {
              sel = i;
              mark();
            }
          });
          return row;
        }),
      );
      hint.style.display = hits.length ? "none" : "";
    };
    const mark = () => [...list.children].forEach((c, i) => c.classList.toggle("on", i === sel));

    const open = (e: Entry) => {
      void call("launcher_launch", { lnk: e.lnk }).catch(() => {});
      input.value = "";
      hits = [];
      paint();
      input.blur();
    };

    const search = async () => {
      const q = input.value.trim();
      const mine = ++seq;
      if (!q) {
        hits = [];
        paint();
        return;
      }
      try {
        const r = await call<Entry[]>("launcher_search", { query: q });
        if (mine !== seq) return;
        hits = r;
        sel = 0;
        paint();
        const need = r.map((e) => e.path).filter((p) => !icons.has(p));
        if (need.length)
          void call<Record<string, string>>("apps_icons", { exes: need }).then((got) => {
            for (const [p, u] of Object.entries(got)) icons.set(p, u);
            if (mine === seq) paint();
          }).catch(() => {});
      } catch {
        /* sin backend */
      }
    };
    input.addEventListener("input", () => void search());
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        if (hits.length) {
          sel = (sel + (ev.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
          mark();
        }
      } else if (ev.key === "Enter" && hits[sel]) {
        open(hits[sel]);
      } else if (ev.key === "Escape") {
        input.value = "";
        hits = [];
        paint();
        input.blur();
      }
    });

    return {
      panel,
      priority: () => 0,
      onShow() {
        island.hold(true);
        window.setTimeout(() => focusField(input), 140);
      },
      onHide() {
        island.hold(false);
        input.blur();
        input.value = "";
        hits = [];
        paint();
      },
    };
  },
};
