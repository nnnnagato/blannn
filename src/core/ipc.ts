import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type MockModule = typeof import("./mock");
let mock: Promise<MockModule> | null = null;
const loadMock = () => (mock ??= import("./mock"));

/** Llama a un comando de Rust. Fuera de Tauri (solo en desarrollo web) usa un mock. */
export async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri) return invoke<T>(cmd, args);
  if (import.meta.env.DEV) return (await loadMock()).mockCall<T>(cmd, args);
  throw new Error("blannn debe ejecutarse dentro de Tauri");
}

/**
 * Escucha un evento de Rust. Se registra sobre la ventana actual: los eventos
 * dirigidos a una ventana concreta (`emit_to`) solo llegan así, y los globales también.
 */
export async function on<T>(event: string, cb: (payload: T) => void): Promise<() => void> {
  if (isTauri) {
    try {
      return await getCurrentWebviewWindow().listen<T>(event, (e) => cb(e.payload));
    } catch (err) {
      // Un evento que no se pueda escuchar no debe tumbar la ventana entera.
      void invoke("ui_log", { msg: `no se pudo escuchar "${event}": ${String(err)}` }).catch(() => {});
      return () => {};
    }
  }
  if (import.meta.env.DEV) return (await loadMock()).mockOn<T>(event, cb);
  return () => {};
}
