/**
 * API pública de módulos de blannn.
 *
 * Un módulo es un objeto con `id`, `name`, `icon` y una función `create(ctx)` que
 * devuelve un panel (vista expandida) y, opcionalmente, una vista compacta.
 * Ver docs/MODULES.md.
 */
import type { call, on } from "./ipc";
import type { ConfigStore } from "./config";
import type { VolumeService } from "./volume";
import type { h, icon, registerIcon } from "./dom";
import type { t, Lang } from "./i18n";

export interface IslandApi {
  /** ¿Está expandida ahora? */
  readonly expanded: boolean;
  /** Muestra el módulo `id` unos instantes aunque la isla esté compacta. */
  peek(id: string, ms?: number): void;
  /** Expande la isla en el módulo `id` (y la fija si `pin`). */
  open(id: string, pin?: boolean): void;
  /** Mientras `on` sea true la isla no se colapsa (p. ej. al arrastrar). */
  hold(on: boolean): void;
  /** Tiñe el cristal con un color "r, g, b" (o null para quitarlo). */
  setTint(rgb: string | null): void;
  /** Pide recalcular qué vista compacta se muestra (tras cambiar `priority`). */
  refresh(): void;
  /** Vuelve a construir pestañas y módulos (p. ej. tras activar/desactivar uno). */
  reload(): void;
}

export interface ModuleContext {
  call: typeof call;
  on: typeof on;
  config: ConfigStore;
  island: IslandApi;
  volume: VolumeService;
  h: typeof h;
  icon: typeof icon;
  registerIcon: typeof registerIcon;
  t: typeof t;
  lang: () => Lang;
}

export interface ModuleInstance {
  /** Vista expandida (máx. ~416 × 160 px). */
  panel: HTMLElement;
  /** Vista compacta (alto 36 px). */
  compact?: HTMLElement;
  /** Ancho de la vista compacta en px (80–240). */
  compactWidth?: number;
  /** 0 = no aparece en la vista compacta; gana la prioridad más alta. */
  priority(): number;
  /** El panel pasó a ser visible / invisible. Úsalo para pausar temporizadores. */
  onShow?(): void;
  onHide?(): void;
  /** Rueda del ratón sobre la isla compacta. Devuelve true si la consumió. */
  onCompactWheel?(deltaY: number): boolean;
  dispose?(): void;
}

export interface ModuleDef {
  id: string;
  name: string | Partial<Record<Lang, string>>;
  /** Nombre de icono (ver `icon()`), o registra uno con `registerIcon`. */
  icon: string;
  /** Orden de la pestaña (menor = más a la izquierda). */
  order?: number;
  /** true = no se puede desactivar desde Ajustes. */
  core?: boolean;
  /** Lo rellena blannn para módulos cargados desde la carpeta de usuario. */
  user?: boolean;
  create(ctx: ModuleContext): ModuleInstance | Promise<ModuleInstance>;
}
