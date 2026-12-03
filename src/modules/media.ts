import type { ModuleDef } from "../core/module";
import type { MediaInfo, MediaSnapshot } from "../core/types";
import { fmtTime } from "../core/dom";
import { dominantColor } from "../core/color";
import { slider, glassButton } from "../ui/controls";

const EMPTY: MediaInfo = {
  active: false, title: "", artist: "", album: "", app: "", playing: false,
  canPrev: false, canNext: false, canSeek: false, durationMs: 0, positionMs: 0,
};

/** "spotify.exe" → "Spotify", "chrome.exe" → "Chrome". */
function prettyApp(id: string): string {
  const base = id.split(/[\\!/]/).pop() ?? id;
  const name = base.replace(/\.exe$/i, "").replace(/^microsoft\./i, "");
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : "";
}

export const media: ModuleDef = {
  id: "media",
  name: { es: "Música", en: "Music" },
  icon: "music",
  order: 10,
  core: false,
  create({ call, on, h, icon, t, island, volume }) {
    let info: MediaInfo = EMPTY;
    let thumb: string | null = null;
    let receivedAt = performance.now();
    let visible = false;
    let tint: string | null = null;
    let tick = 0;

    // ── panel ──
    const artImg = h("img", { class: "art-img", alt: "", draggable: false });
    const artPh = h("div", { class: "art-ph" }, icon("music", 34));
    const art = h("div", { class: "art" }, artPh, artImg);
    const title = h("div", { class: "m-title" });
    const artist = h("div", { class: "m-artist" });
    const chip = h("span", { class: "chip glass" });
    const fill = h("div", { class: "tide-fill" });
    const bar = h("div", { class: "tide seek" }, fill);
    const cur = h("span", { class: "t-cur" }, "0:00");
    const dur = h("span", { class: "t-dur" }, "0:00");
    const btnPrev = glassButton("prev", "Previous", () => void call("media_cmd", { cmd: "prev" }));
    const btnPlay = glassButton("play", "Play / Pause", () => void call("media_cmd", { cmd: "play_pause" }), "big primary");
    const btnNext = glassButton("next", "Next", () => void call("media_cmd", { cmd: "next" }));
    const vIcon = glassButton("volume", t("volume.name"), () => void volume.toggleMute(), "small");
    const vSl = slider({
      value: volume.state.level,
      label: t("volume.name"),
      hold: (on) => island.hold(on),
      onInput: (v) => volume.setLevel(v),
      class: "sl-mini",
    });
    const emptyTitle = h("div", { class: "m-title" }, t("media.none"));
    const emptyHint = h("div", { class: "m-artist" }, t("media.none.hint"));
    const empty = h("div", { class: "m-empty" }, emptyTitle, emptyHint);
    const panel = h(
      "div",
      { class: "media is-empty" },
      art,
      h("div", { class: "m-meta" }, title, artist, chip),
      h("div", { class: "m-prog" }, cur, bar, dur),
      h("div", { class: "m-ctl" }, h("div", { class: "m-btns" }, btnPrev, btnPlay, btnNext), h("div", { class: "m-vol" }, vIcon, vSl.el)),
      empty,
    );

    // ── compacta ──
    const cArt = h("img", { class: "cv-art", alt: "", draggable: false });
    const cTitle = h("span", { class: "cv-title" });
    const eq = h("span", { class: "eq" }, h("i"), h("i"), h("i"), h("i"));
    const compact = h("div", { class: "cv-media" }, cArt, cTitle, eq);

    // ── pintado ──
    const position = () => {
      if (!info.durationMs) return info.positionMs;
      const p = info.positionMs + (info.playing ? performance.now() - receivedAt : 0);
      return Math.min(p, info.durationMs);
    };
    const paintProgress = () => {
      const p = position();
      const frac = info.durationMs ? p / info.durationMs : 0;
      bar.style.setProperty("--v", String(frac));
      cur.textContent = fmtTime(p);
      dur.textContent = info.durationMs ? fmtTime(info.durationMs) : "--:--";
    };
    const syncTick = () => {
      const need = visible && info.playing && info.durationMs > 0;
      if (need && !tick) tick = window.setInterval(paintProgress, 250);
      if (!need && tick) {
        clearInterval(tick);
        tick = 0;
      }
    };
    const paintTint = () => island.setTint(visible && info.active && info.playing ? tint : null);

    const paint = () => {
      const has = info.active && (info.title || info.artist);
      panel.classList.toggle("is-empty", !has);
      panel.classList.toggle("is-playing", info.playing);
      compact.classList.toggle("playing", info.playing);
      const ttl = info.title || t("media.unknown");
      title.textContent = ttl;
      cTitle.textContent = ttl;
      artist.textContent = [info.artist, info.album].filter(Boolean).join(" · ");
      const app = prettyApp(info.app);
      chip.textContent = app;
      chip.style.display = app ? "" : "none";
      btnPlay.replaceChildren(icon(info.playing ? "pause" : "play", 26));
      btnPrev.disabled = !info.canPrev;
      btnNext.disabled = !info.canNext;
      bar.classList.toggle("no-seek", !info.canSeek);
      artImg.style.display = thumb ? "" : "none";
      cArt.style.display = thumb ? "" : "none";
      paintProgress();
      syncTick();
      paintTint();
      island.refresh();
    };

    const paintVolume = () => {
      const s = volume.state;
      vSl.set(s.muted ? 0 : s.level);
      vIcon.replaceChildren(icon(s.muted || s.level === 0 ? "mute" : "volume", 18));
    };
    const unsubVol = volume.subscribe(paintVolume);
    paintVolume();

    const setThumb = (t: string | null) => {
      thumb = t;
      artImg.src = t ?? "";
      cArt.src = t ?? "";
      tint = null;
      if (t) {
        void dominantColor(t).then((c) => {
          if (thumb === t) {
            tint = c;
            paintTint();
          }
        });
      }
      paint();
    };

    // seek al pulsar la barra
    bar.addEventListener("pointerdown", (e) => {
      if (!info.canSeek || !info.durationMs) return;
      const r = bar.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const ms = Math.round(frac * info.durationMs);
      info = { ...info, positionMs: ms };
      receivedAt = performance.now();
      paintProgress();
      void call("media_seek", { positionMs: ms });
    });

    const offs: Array<() => void> = [];
    void on<MediaInfo>("media:info", (i) => {
      info = i;
      receivedAt = performance.now();
      paint();
    }).then((f) => offs.push(f));
    void on<string | null>("media:thumb", (tb) => setThumb(tb)).then((f) => offs.push(f));
    void call<MediaSnapshot>("media_get")
      .then((s) => {
        info = s.info;
        receivedAt = performance.now();
        setThumb(s.thumb);
      })
      .catch(() => {});

    paint();

    return {
      panel,
      compact,
      compactWidth: 224,
      priority: () => 0, // la vista de reposo (Home) ya muestra barras y carátula
      onShow() {
        visible = true;
        void volume.refresh();
        paintProgress();
        syncTick();
        paintTint();
      },
      onHide() {
        visible = false;
        syncTick();
        paintTint();
      },
      dispose() {
        offs.forEach((f) => f());
        unsubVol();
        clearInterval(tick);
      },
    };
  },
};
