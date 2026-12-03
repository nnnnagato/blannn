import { on } from "./ipc";
import type { Host } from "./host";
import type { Rect } from "./regions";

/**
 * Ocultado inteligente de una pieza (dock o isla), por monitor.
 *
 * Rust avisa (`zones:busy`) cuando una ventana toca la zona de reposo de la pieza. Entonces se
 * esconde en su borde; al llevar el ratón al borde (zona `edge-*`) reaparece, y se vuelve a
 * esconder poco después de que el ratón se vaya. Si la opción está apagada no hace nada.
 */
export class AutoHide {
  away = false;
  private busy = false;
  private peek = false;
  private timer = 0;
  private offs: Array<() => void> = [];

  constructor(
    private host: Host,
    private id: "dock" | "island",
    private owns: string[],
    private enabled: () => boolean,
    /** Rectángulo de la pieza en reposo (px lógicos de la ventana). */
    private rest: () => Rect | null,
    /** Franja del borde que la hace reaparecer. */
    private edge: () => Rect | null,
    /** ¿Hay algo que la mantiene visible (isla abierta, menú abierto…)? */
    private hold: () => boolean,
    private onAway: (away: boolean) => void,
  ) {}

  async start(): Promise<void> {
    this.offs.push(
      await on<{ dock: boolean; island: boolean }>("zones:busy", (p) => {
        this.busy = !!p[this.id];
        this.update();
      }),
      this.host.hub.onOver((over) => this.over(over)),
    );
    this.update();
  }

  dispose(): void {
    this.offs.forEach((f) => f());
    clearTimeout(this.timer);
    this.host.hub.remove(`zone-${this.id}`);
    this.host.hub.remove(`edge-${this.id}`);
  }

  /** Reenvía zonas y recalcula (llamar al cambiar tamaño, posición o configuración). */
  refresh(): void {
    this.update();
  }

  private over(over: string | null): void {
    if (over && this.owns.includes(over)) {
      this.peek = true;
      clearTimeout(this.timer);
    } else if (this.peek) {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => {
        this.peek = false;
        this.update();
      }, 500);
    }
    this.update();
  }

  private update(): void {
    const on = this.enabled();
    const { hub } = this.host;
    hub.set(`zone-${this.id}`, on ? this.rest() : null, false);
    const away = on && this.busy && !this.peek && !this.hold();
    hub.set(`edge-${this.id}`, away ? this.edge() : null, false);
    if (away !== this.away) {
      this.away = away;
      this.onAway(away);
    }
  }
}
