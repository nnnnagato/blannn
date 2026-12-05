import { call } from "./ipc";

/**
 * Las ventanas de blannn nacen "sin foco" para no quitárselo a lo que el usuario esté haciendo; por eso
 * Windows no les entrega el teclado y un `<input>` no recibe letras. Este módulo activa la ventana mientras
 * hay un campo de texto en uso y la suelta al terminar (el foco vuelve a la app anterior).
 *
 * Al activarse la ventana, el sistema reajusta el foco y la página recibe `blur`/`focusout` pasajeros: por eso
 * no se suelta nada mientras el usuario "quiere" ese campo; se suelta solo con un clic fuera, Escape, o al
 * perder de verdad el foco (otra app).
 */
const TEXT = /^(text|search|url|number|email|password|tel)$/i;
type Field = HTMLInputElement | HTMLTextAreaElement;
const isField = (n: EventTarget | null): n is Field => (n instanceof HTMLInputElement && TEXT.test(n.type)) || n instanceof HTMLTextAreaElement;

let active = false;
let wanted: Field | null = null;
let release = 0;

function set(on: boolean): Promise<void> {
  if (on === active) return Promise.resolve();
  active = on;
  return call("text_focus", { on }).catch(() => {});
}

/** Empuja el foco al campo varias veces: la activación de la ventana llega unos milisegundos después. */
function grab(el: Field): void {
  wanted = el;
  clearTimeout(release);
  let asked = false;
  for (const ms of [0, 60, 160, 340, 700]) {
    window.setTimeout(() => {
      if (wanted !== el || !el.isConnected) return;
      if (document.activeElement !== el) el.focus({ preventScroll: true });
      if (!document.hasFocus() && !asked) {
        asked = true;
        active = false; // vuelve a pedir la activación a Rust
        void set(true).then(() => wanted === el && el.focus({ preventScroll: true }));
      }
    }, ms);
  }
}

function drop(delay = 0): void {
  clearTimeout(release);
  release = window.setTimeout(() => {
    if (isField(document.activeElement) && wanted === document.activeElement) return;
    wanted = null;
    void set(false);
  }, delay);
}

/** Enfoca un campo y activa la ventana (para abrir un módulo con el cursor ya en el campo de búsqueda). */
export function focusField(el: Field): void {
  clearTimeout(release);
  wanted = el;
  void set(true).then(() => grab(el));
}

export function initTextFocus(): void {
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (isField(e.target)) {
        const el = e.target;
        clearTimeout(release);
        wanted = el;
        void set(true).then(() => grab(el));
      } else if (active) {
        wanted = null;
        drop(60);
      }
    },
    true,
  );
  document.addEventListener("focusin", (e) => {
    if (!isField(e.target)) return;
    wanted = e.target;
    clearTimeout(release);
    void set(true);
  });
  document.addEventListener("focusout", (e) => {
    if (!isField(e.target) || e.target !== wanted) return;
    // Si la ventana sigue activa fue el usuario quien se fue del campo; si no, es el reajuste de la activación.
    if (document.hasFocus() && !isField(e.relatedTarget)) {
      wanted = null;
      drop(160);
    }
  });
  // Cuando la ventana recibe el foco del sistema se devuelve al campo que el usuario estaba usando.
  window.addEventListener("focus", () => {
    if (wanted?.isConnected && document.activeElement !== wanted) wanted.focus({ preventScroll: true });
  });
  // Foco perdido de verdad (clic en otra app): si no vuelve en un momento, se suelta.
  window.addEventListener("blur", () => {
    clearTimeout(release);
    release = window.setTimeout(() => {
      if (document.hasFocus()) return;
      wanted = null;
      void set(false);
    }, 450);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && active) {
      wanted = null;
      drop(0);
    }
  });
}
