import { call } from "./ipc";
import type { AppConfig, ConfigPatch } from "./types";
import { resolveLang, setLang } from "./i18n";

type Listener = (c: AppConfig) => void;

function hexToRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

export class ConfigStore {
  value!: AppConfig;
  private listeners = new Set<Listener>();

  async load(): Promise<void> {
    this.value = this.normalize(await call<AppConfig>("get_config"));
    this.apply();
  }

  /** Aplica el parche en Rust (valida y persiste) y actualiza la interfaz. */
  async set(patch: ConfigPatch): Promise<void> {
    this.value = this.normalize(await call<AppConfig>("set_config", { patch }));
    this.apply();
    this.listeners.forEach((l) => l(this.value));
  }

  /** Tolera un backend más antiguo (p. ej. otra instancia aún abierta) que no envíe campos nuevos. */
  private normalize(c: AppConfig): AppConfig {
    c.module_order ??= [];
    c.disabled_modules ??= [];
    return c;
  }

  /** Recarga desde Rust (p. ej. si cambió desde la bandeja). */
  async reload(): Promise<void> {
    await this.load();
    this.listeners.forEach((l) => l(this.value));
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

  /** "auto" sigue el tema de Windows. */
  resolveTheme(): "light" | "dark" {
    const t = this.value.theme;
    if (t === "light" || t === "dark") return t;
    return this.mq?.matches ? "dark" : "light";
  }

  /** Reaplica el tema cuando Windows cambia de claro a oscuro. */
  watchSystemTheme(): void {
    this.mq?.addEventListener("change", () => {
      if (this.value.theme === "auto") document.documentElement.dataset.theme = this.resolveTheme();
    });
  }

  private apply(): void {
    const root = document.documentElement;
    root.style.setProperty("--accent", this.value.accent);
    root.style.setProperty("--accent-rgb", hexToRgb(this.value.accent));
    const [r, g, b] = hexToRgb(this.value.accent).split(",").map((n) => Number(n));
    root.style.setProperty("--on-accent", 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#14161b" : "#ffffff");
    root.dataset.theme = this.resolveTheme();
    setLang(resolveLang(this.value.language));
  }
}
