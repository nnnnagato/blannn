import { call } from "./ipc";
import type { ModuleDef } from "./module";
import type { UserModuleSource } from "./types";
import { clock } from "../modules/clock";
import { calendar } from "../modules/calendar";
import { media } from "../modules/media";
import { settings } from "../modules/settings";
import { status } from "../modules/status";
import { control } from "../modules/control";
import { mixer } from "../modules/mixer";
import { apps } from "../modules/apps";
import { launcher } from "../modules/launcher";
import { clipboard } from "../modules/clipboard";

/**
 * Módulos incluidos. Para añadir uno nuevo: crea `src/modules/mi-modulo.ts`,
 * expórtalo aquí y listo. (Los módulos de usuario no necesitan recompilar:
 * ver docs/MODULES.md.)
 */
export const builtinModules: ModuleDef[] = [media, launcher, clipboard, control, mixer, apps, calendar, clock, status, settings];

let loaded: ModuleDef[] = [...builtinModules];

export const allModules = (): ModuleDef[] => loaded;

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function valid(def: unknown): def is ModuleDef {
  const d = def as Partial<ModuleDef> | null;
  return !!d && typeof d.id === "string" && ID_RE.test(d.id) && typeof d.create === "function" && typeof d.icon === "string" && !!d.name;
}

/** Carga los módulos de `%APPDATA%\blannn\modules`. Un módulo roto no afecta al resto. */
export async function loadUserModules(): Promise<void> {
  let sources: UserModuleSource[] = [];
  try {
    sources = await call<UserModuleSource[]>("list_user_modules");
  } catch {
    return;
  }
  const extra: ModuleDef[] = [];
  for (const s of sources) {
    const url = URL.createObjectURL(new Blob([s.source], { type: "text/javascript" }));
    try {
      const mod = await import(/* @vite-ignore */ url);
      const def = (mod.default ?? mod.module) as unknown;
      if (!valid(def)) throw new Error("exporta un módulo inválido (id, name, icon y create son obligatorios)");
      if (builtinModules.some((b) => b.id === def.id) || extra.some((e) => e.id === def.id)) throw new Error(`el id "${def.id}" ya existe`);
      extra.push({ ...def, user: true, core: false });
    } catch (err) {
      console.error(`[blannn] módulo de usuario "${s.id}" ignorado:`, err);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  loaded = [...builtinModules, ...extra];
}
