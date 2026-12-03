# Crear módulos para blannn

Un módulo añade una pestaña a la isla (y, si quiere, una vista compacta). Hay dos formas de crearlos.

## A) Módulo de usuario (sin compilar)

Pon un archivo `.js` en `%APPDATA%\blannn\modules\` (Ajustes → *Abrir carpeta de módulos*), o una carpeta con `index.js`. Se carga al iniciar blannn. Ejemplo mínimo, `hola.js`:

```js
export default {
  id: "hola",                              // único, [a-z0-9_-]
  name: { es: "Hola", en: "Hello" },
  icon: "puzzle",                          // ver iconos abajo
  order: 60,                               // posición de la pestaña
  create({ h, call, t }) {
    const panel = h("div", { style: "display:grid;place-items:center;height:100%" }, "¡Hola!");
    return { panel, priority: () => 0 };
  },
};
```

> **Seguridad:** un módulo de usuario se ejecuta con los mismos permisos que blannn (puede llamar a cualquier comando de Rust). Instala solo módulos en los que confíes. Si uno falla, se ignora y se escribe el motivo en la consola.

## B) Módulo integrado (con compilación)

1. Crea `src/modules/mi-modulo.ts` y exporta un `ModuleDef` (los tipos están en `src/core/module.ts`).
2. Añádelo a `builtinModules` en `src/core/registry.ts`.
3. `npm run dev:web` para verlo en el navegador con datos simulados (`src/core/mock.ts`), o `npm run dev` para la app real.

## Contrato

```ts
create(ctx): {
  panel: HTMLElement;          // vista expandida, ~416 × 162 px
  compact?: HTMLElement;       // vista compacta, 36 px de alto
  compactWidth?: number;       // 80–240 px
  priority(): number;          // 0 = no aparece en la isla compacta; gana la más alta
  onShow?(); onHide?();        // panel visible / oculto → pausa aquí tus temporizadores
  onCompactWheel?(dy): boolean;// rueda sobre la isla compacta
  dispose?();
}
```

Prioridades usadas por los módulos incluidos: reloj 1 · música 10 · Claude (listo) 25 · Claude (trabajando) 30 · Claude (necesita atención) 50 · volumen (rueda) 60.

`ctx` ofrece:

| Campo | Para qué |
|---|---|
| `call(cmd, args)` / `on(evento, cb)` | Comandos y eventos de Rust |
| `island.peek(id, ms)` | Mostrar tu módulo unos segundos (avisos) |
| `island.open(id, pin?)`, `island.hold(on)` | Abrir la isla / impedir que se cierre mientras arrastras |
| `island.setTint("r, g, b")` | Teñir el cristal con un color |
| `island.refresh()` | Recalcular la vista compacta tras cambiar `priority()` |
| `volume` | Servicio de volumen compartido |
| `config.value` | Configuración actual (solo lectura) |
| `h(tag, attrs, ...hijos)`, `icon(nombre)`, `registerIcon(nombre, svg)` | Utilidades de DOM |
| `t(clave)`, `lang()` | Textos del idioma activo |

Clases CSS listas para usar: `glass` (material líquido), `gbtn`, `pill-btn`, `chip`, `tide` / `tide-fill` (barra con `--v: 0..1`), `scroll`.

Iconos incluidos: `play pause next prev volume mute music spark clock sliders pin check alert puzzle`.

## Buenas prácticas de rendimiento

- No dejes `setInterval` corriendo con el panel oculto: arráncalos en `onShow` y páralos en `onHide`.
- Evita imágenes grandes: el WebView las decodifica en memoria.
- Un módulo pesado (red, procesos) es mejor hacerlo en Rust como comando/evento y dejar el frontend solo para pintar.

## Comandos de sistema disponibles para módulos

`sys_stats` (CPU/RAM/batería), `radios_get` / `radio_set`, `brightness_get` / `brightness_set`,
`mixer_list` / `mixer_set`, `audio_outputs` / `audio_set_output(id)`, `wireless_devices`. Todos son asíncronos y no bloquean la interfaz. Consúltalos solo
mientras el módulo esté visible (`onShow` / `onHide`) para no gastar CPU ni RAM.
