import { call } from "./ipc";
import type { VolumeState } from "./types";
import { clamp } from "./dom";

type Listener = (s: VolumeState) => void;

/** Servicio compartido de volumen: estado optimista + "última orden gana". */
export class VolumeService {
  state: VolumeState = { level: 0, muted: false };
  /** true tras la primera lectura real del sistema. */
  loaded = false;
  private listeners = new Set<Listener>();
  private inflight = false;
  private pending: number | null = null;

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(): void {
    this.listeners.forEach((l) => l(this.state));
  }

  async refresh(): Promise<void> {
    try {
      this.state = await call<VolumeState>("volume_get");
      this.loaded = true;
      this.emit();
    } catch {
      /* sin dispositivo de audio: se ignora */
    }
  }

  setLevel(level: number): void {
    level = clamp(level, 0, 1);
    this.state = { level, muted: level > 0 ? false : this.state.muted };
    this.emit();
    this.pending = level;
    void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.inflight) return;
    this.inflight = true;
    try {
      while (this.pending !== null) {
        const v = this.pending;
        this.pending = null;
        const s = await call<VolumeState>("volume_set", { level: v }).catch(() => null);
        // Si no llegó otra orden mientras tanto, adopta el valor real del sistema.
        if (s && this.pending === null) {
          this.state = s;
          this.emit();
        }
      }
    } finally {
      this.inflight = false;
    }
  }

  async toggleMute(): Promise<void> {
    const want = !this.state.muted;
    this.state = { ...this.state, muted: want };
    this.emit();
    try {
      this.state = await call<VolumeState>("volume_mute", { muted: want });
      this.emit();
    } catch {
      /* se corrige en el siguiente refresh */
    }
  }
}
