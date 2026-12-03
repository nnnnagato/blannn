import type { ModuleDef } from "../core/module";
import type { ClaudeInfo, ClaudeSession } from "../core/types";
import { fmtTime } from "../core/dom";
import { fmtTokens } from "../core/side";

const ORANGE = "226, 140, 108";
const DONE_MS = 6000;

export const claude: ModuleDef = {
  id: "claude",
  name: { es: "Claude", en: "Claude" },
  icon: "spark",
  order: 30,
  create({ call, on, h, icon, t, island }) {
    let sessions: ClaudeSession[] = [];
    let info: ClaudeInfo = { running: false, port: 0, error: null, hooks_installed: false };
    let visible = false;
    let doneUntil = 0;
    let timer = 0;
    let doneTimer = 0;

    // ── compacta: orbe que "respira" + texto ──
    const orb = h("span", { class: "orb" });
    const cText = h("span", { class: "cv-text" });
    const compact = h("div", { class: "cv-claude" }, orb, cText);

    // ── panel ──
    const list = h("div", { class: "cl-list scroll" });
    const emptyBox = h(
      "div",
      { class: "cl-empty" },
      h("div", { class: "cl-empty-ico" }, icon("spark", 26)),
      h("div", { class: "m-title" }, t("claude.empty")),
      h("div", { class: "m-artist" }, t("claude.empty.hint")),
    );
    const status = h("span", { class: "chip glass" });
    const btn = h("button", { class: "pill-btn glass", type: "button" });
    const head = h("div", { class: "cl-head" }, h("span", { class: "cl-title" }, "Claude Code"), status, btn);
    const panel = h("div", { class: "claude" }, head, list, emptyBox);

    const active = () => sessions.filter((s) => s.status !== "idle");
    const verb = (s: ClaudeSession) => {
      if (!s.tool) return t("claude.working");
      const k = `claude.verb.${s.tool}`;
      const v = t(k);
      return v === k ? s.tool : v;
    };
    const lineFor = (s: ClaudeSession) => {
      if (s.status === "attention") return s.message || t("claude.attention");
      if (s.status === "working") return s.detail ? `${verb(s)} · ${s.detail}` : verb(s);
      return t("claude.idle");
    };

    const paintCompact = () => {
      const s = active().sort((a, b) => (a.status === "attention" ? -1 : 0) - (b.status === "attention" ? -1 : 0))[0];
      const done = performance.now() < doneUntil;
      compact.dataset.state = s ? s.status : done ? "done" : "idle";
      if (s) cText.textContent = s.status === "attention" ? t("claude.attention") : s.detail ? `${verb(s)} · ${s.detail}` : verb(s);
      else if (done) cText.textContent = t("claude.done");
    };

    const paintPanel = () => {
      const n = sessions.length;
      panel.classList.toggle("is-empty", n === 0);
      list.replaceChildren(
        ...sessions.map((s) => {
          const el = h(
            "div",
            { class: `cl-row ${s.status}`, "data-id": s.id },
            h("span", { class: "dot" }),
            h("div", { class: "cl-main" }, h("div", { class: "cl-proj" }, s.project), h("div", { class: "cl-line" }, lineFor(s))),
            s.usage?.context ? h("span", { class: "cl-tok", title: t("side.context") }, fmtTokens(s.usage.context)) : null,
            h("span", { class: "cl-time", "data-since": s.since_ms, "data-st": s.status }),
          );
          return el;
        }),
      );
      paintTimes();
      const act = active().length;
      status.textContent = info.error ? t("claude.port") : info.hooks_installed ? (act ? `${act} ${t("claude.working").toLowerCase()}` : t("claude.installed")) : t("claude.notinstalled");
      status.classList.toggle("warn", !!info.error || !info.hooks_installed);
      btn.textContent = info.hooks_installed ? t("claude.remove") : t("claude.install");
    };

    const paintTimes = () => {
      const now = Date.now();
      list.querySelectorAll<HTMLElement>(".cl-time").forEach((el) => {
        el.textContent = el.dataset.st === "idle" ? "" : fmtTime(now - Number(el.dataset.since));
      });
    };

    const syncTimer = () => {
      const need = visible && sessions.some((s) => s.status !== "idle");
      if (need && !timer) timer = window.setInterval(paintTimes, 1000);
      if (!need && timer) {
        clearInterval(timer);
        timer = 0;
      }
    };
    const paintTint = () => island.setTint(visible && active().length ? ORANGE : null);

    const update = (next: ClaudeSession[]) => {
      const prev = new Map(sessions.map((s) => [s.id, s.status]));
      for (const s of next) {
        const was = prev.get(s.id);
        if (was === "working" && s.status === "idle") {
          doneUntil = performance.now() + DONE_MS;
          clearTimeout(doneTimer);
          doneTimer = window.setTimeout(() => {
            paintCompact();
            island.refresh();
          }, DONE_MS + 50);
        }
        if (was !== "attention" && s.status === "attention") island.peek("claude", 7000);
      }
      sessions = next;
      paintCompact();
      paintPanel();
      syncTimer();
      paintTint();
      island.refresh();
    };

    const refreshInfo = async () => {
      try {
        info = await call<ClaudeInfo>("claude_info");
      } catch {
        /* sin backend */
      }
      paintPanel();
    };

    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        if (info.hooks_installed) await call("claude_remove_hooks");
        else await call("claude_install_hooks");
      } catch (err) {
        console.error("[blannn] hooks de Claude:", err);
      }
      await refreshInfo();
      btn.disabled = false;
    });

    const offs: Array<() => void> = [];
    void on<ClaudeSession[]>("claude:update", update).then((f) => offs.push(f));
    void call<ClaudeSession[]>("claude_sessions").then((s) => update(s)).catch(() => {});
    void refreshInfo();
    paintCompact();
    paintPanel();

    return {
      panel,
      compact,
      compactWidth: 232,
      priority() {
        const s = sessions;
        if (s.some((x) => x.status === "attention")) return 50;
        if (s.some((x) => x.status === "working")) return 30;
        return performance.now() < doneUntil ? 25 : 0;
      },
      onShow() {
        visible = true;
        void refreshInfo();
        paintTimes();
        syncTimer();
        paintTint();
      },
      onHide() {
        visible = false;
        syncTimer();
        paintTint();
      },
      dispose() {
        offs.forEach((f) => f());
        clearInterval(timer);
        clearTimeout(doneTimer);
      },
    };
  },
};
