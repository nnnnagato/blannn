import type { ModuleDef } from "../core/module";
import { registerIcon } from "../core/dom";

registerIcon("power", '<path d="M12 3.5v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M7 6.6a7.2 7.2 0 1 0 10 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>');

interface BgApp {
  exe: string;
  name: string;
  procs: number;
  visible: boolean;
  memMb: number;
}

/**
 * Cerrar aplicaciones sin abrir el Administrador de tareas.
 * Incluye las que viven en la bandeja (Spotify, Discord, Steam…): al cerrar su ventana solo se
 * ocultan y no vuelven a aparecer en la barra de tareas, pero siguen consumiendo RAM.
 * Se consulta solo mientras la pestaña está visible.
 */
const fmtMem = (mb: number): string => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);

export const apps: ModuleDef = {
  id: "apps",
  name: { es: "Cerrar apps", en: "Close apps" },
  icon: "power",
  order: 28,
  create({ h, icon, call, island, t }) {
    const list = h("div", { class: "ap-list" });
    const empty = h("div", { class: "mx-empty on" }, t("apps.empty"));
    const total = h("span", { class: "ap-total" });
    const panel = h("div", { class: "apps" }, h("div", { class: "ap-head" }, h("span", {}, t("apps.title")), total), list, empty);

    const icons = new Map<string, string>();
    const rows = new Map<string, { el: HTMLElement; ico: HTMLElement; btn: HTMLButtonElement; mem: HTMLElement; reset: number }>();

    const make = (a: BgApp) => {
      const ico = h("span", { class: "mx-ico" }, a.name.slice(0, 1).toUpperCase());
      const badge = h("span", { class: "ap-badge" + (a.visible ? "" : " bg") }, a.visible ? t("apps.open") : t("apps.tray"));
      const mem = h("span", { class: "ap-mem" });
      const btn = h("button", { class: "ap-close", type: "button", "aria-label": t("apps.close") }, icon("power", 15)) as HTMLButtonElement;
      const el = h("div", { class: "ap-row" }, ico, h("span", { class: "ap-name" }, a.name), badge, mem, btn);
      const row = { el, ico, btn, mem, reset: 0 };
      // Doble clic deliberado: el primero arma el botón, el segundo cierra.
      btn.addEventListener("click", () => {
        if (!btn.classList.contains("arm")) {
          btn.classList.add("arm");
          btn.replaceChildren(t("apps.confirm"));
          island.hold(true);
          row.reset = window.setTimeout(() => disarm(row), 2500);
          return;
        }
        clearTimeout(row.reset);
        island.hold(false);
        el.classList.add("closing");
        btn.disabled = true;
        void call("bg_app_close", { exe: a.exe })
          .catch(() => el.classList.remove("closing"))
          .finally(() => window.setTimeout(() => void tick(), 350));
      });
      return row;
    };
    const disarm = (r: { btn: HTMLButtonElement }) => {
      r.btn.classList.remove("arm");
      r.btn.replaceChildren(icon("power", 15));
      island.hold(false);
    };

    const paintIcons = () => {
      for (const [exe, r] of rows) {
        const url = icons.get(exe);
        if (url && !r.ico.firstElementChild) {
          const img = document.createElement("img");
          img.src = url;
          img.alt = "";
          img.draggable = false;
          r.ico.replaceChildren(img);
        }
      }
    };

    const sync = (items: BgApp[]) => {
      const seen = new Set(items.map((a) => a.exe));
      for (const [exe, r] of rows) {
        if (!seen.has(exe)) {
          clearTimeout(r.reset);
          r.el.remove();
          rows.delete(exe);
        }
      }
      let prev: HTMLElement | null = null;
      for (const a of items) {
        let r = rows.get(a.exe);
        if (!r) {
          r = make(a);
          rows.set(a.exe, r);
        }
        r.mem.textContent = fmtMem(a.memMb);
        // Mantiene el orden del backend sin recrear las filas existentes (y mete las nuevas).
        const at: Element | null = prev ? prev.nextElementSibling : list.firstElementChild;
        if (at !== r.el) (prev ? prev.after(r.el) : list.prepend(r.el));
        prev = r.el;
      }
      total.textContent = t("apps.total").replace("{0}", fmtMem(items.reduce((s, a) => s + a.memMb, 0)));
      empty.classList.toggle("on", rows.size === 0);
      const need = items.map((a) => a.exe).filter((e) => !icons.has(e));
      if (need.length)
        void call<Record<string, string>>("apps_icons", { exes: need })
          .then((got) => {
            for (const [e, u] of Object.entries(got)) icons.set(e, u);
            paintIcons();
          })
          .catch(() => {});
      paintIcons();
    };

    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        sync(await call<BgApp[]>("bg_apps"));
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
      },
      onHide() {
        for (const r of rows.values()) if (r.btn.classList.contains("arm")) {
          clearTimeout(r.reset);
          disarm(r);
        }
      },
      dispose() {
        for (const r of rows.values()) clearTimeout(r.reset);
      },
    };
  },
};
