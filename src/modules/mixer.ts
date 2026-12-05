import type { ModuleDef } from "../core/module";
import { slider } from "../ui/controls";
import { registerIcon } from "../core/dom";

registerIcon("mixer", '<path d="M6 4v16M12 4v16M18 4v16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="6" cy="14" r="2.4"/><circle cx="12" cy="8" r="2.4"/><circle cx="18" cy="15.6" r="2.4"/>');
registerIcon("chev", '<path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>');

interface MixApp {
  exe: string;
  name: string;
  volume: number;
  muted: boolean;
}

interface OutDev {
  id: string;
  name: string;
  default: boolean;
}

export const mixer: ModuleDef = {
  id: "mixer",
  name: { es: "Mezclador", en: "Mixer" },
  icon: "mixer",
  order: 26,
  create({ h, icon, call, island, t }) {
    const list = h("div", { class: "mx-list" });
    const empty = h("div", { class: "mx-empty on" }, t("mixer.empty"));

    // ── Salida de audio (monitor, auriculares…) ──
    const outName = h("span", { class: "mx-oname" }, "–");
    const outBtn = h("button", { class: "mx-out", type: "button", "aria-label": t("mixer.output") }, icon("volume", 14), outName, icon("chev", 14)) as HTMLButtonElement;
    const outs = h("div", { class: "mx-outs" });
    const body = h("div", { class: "mx-body" }, list, empty);
    const panel = h("div", { class: "mixer" }, h("div", { class: "mx-head" }, outBtn), body, outs);

    let devices: OutDev[] = [];
    const paintOut = () => {
      const cur = devices.find((d) => d.default);
      outName.textContent = cur ? cur.name : t("mixer.nodev");
      outBtn.disabled = devices.length === 0;
      outs.replaceChildren(
        ...devices.map((d) => {
          const b = h("button", { class: "mx-opt" + (d.default ? " on" : ""), type: "button" }, h("span", { class: "mx-optn" }, d.name), d.default ? icon("check", 14) : "") as HTMLButtonElement;
          b.addEventListener("click", () => {
            devices = devices.map((x) => ({ ...x, default: x.id === d.id }));
            paintOut();
            panel.classList.remove("pick");
            void call("audio_set_output", { id: d.id })
              .catch(() => {})
              .finally(() => void loadOuts());
          });
          return b;
        }),
      );
    };
    const loadOuts = async () => {
      try {
        devices = await call<OutDev[]>("audio_outputs");
        paintOut();
      } catch {
        /* sin backend */
      }
    };
    outBtn.addEventListener("click", () => {
      panel.classList.toggle("pick");
      if (panel.classList.contains("pick")) void loadOuts();
    });

    interface Row {
      el: HTMLElement;
      sl: ReturnType<typeof slider>;
      mute: HTMLButtonElement;
      ico: HTMLElement;
      app: MixApp;
    }
    const rows = new Map<string, Row>();
    const icons = new Map<string, string>();

    const paintRow = (r: Row) => {
      r.sl.set(r.app.muted ? 0 : r.app.volume);
      r.el.classList.toggle("muted", r.app.muted);
      r.mute.replaceChildren(icon(r.app.muted ? "mute" : "volume", 16));
    };

    const make = (app: MixApp): Row => {
      const ico = h("span", { class: "mx-ico" }, app.name.slice(0, 1).toUpperCase());
      const mute = h("button", { class: "mx-mute", type: "button", "aria-label": t("volume.muted") }) as HTMLButtonElement;
      const name = h("span", { class: "mx-name" }, app.name);
      const sl = slider({
        value: app.volume,
        label: app.name,
        hold: (on) => island.hold(on),
        onInput: (v) => {
          row.app.volume = v;
          row.app.muted = false;
          paintRow(row);
          void call("mixer_set", { exe: row.app.exe, volume: v, muted: false }).catch(() => {});
        },
      });
      const el = h("div", { class: "mx-row" }, ico, name, sl.el, mute);
      const row: Row = { el, sl, mute, ico, app };
      mute.addEventListener("click", () => {
        row.app.muted = !row.app.muted;
        paintRow(row);
        void call("mixer_set", { exe: row.app.exe, muted: row.app.muted }).catch(() => {});
      });
      paintRow(row);
      return row;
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

    const sync = (apps: MixApp[]) => {
      const seen = new Set<string>();
      for (const a of apps) {
        seen.add(a.exe);
        const cur = rows.get(a.exe);
        if (!cur) {
          const r = make(a);
          rows.set(a.exe, r);
          list.append(r.el);
        } else {
          cur.app = a;
          paintRow(cur);
        }
      }
      for (const [exe, r] of rows) {
        if (!seen.has(exe) && !r.sl.dragging) {
          r.el.remove();
          rows.delete(exe);
        }
      }
      empty.classList.toggle("on", rows.size === 0);
      const need = [...rows.keys()].filter((e) => !icons.has(e));
      if (need.length)
        void call<Record<string, string>>("apps_icons", { exes: need })
          .then((got) => {
            for (const [e, u] of Object.entries(got)) icons.set(e, u);
            paintIcons();
          })
          .catch(() => {});
    };

    let timer = 0;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        sync(await call<MixApp[]>("mixer_list"));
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
        panel.classList.remove("pick");
        void loadOuts();
        void tick();
        timer = window.setInterval(() => void tick(), 2000);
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
