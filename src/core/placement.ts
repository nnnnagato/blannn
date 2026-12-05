import type { AppConfig, ConfigPatch, IslandPlace } from "./types";

/** Dónde vive la isla en un monitor: con la sincronización activa (o sin ajuste propio) manda el ajuste global. */
export function placementOf(c: AppConfig, monitor: string): IslandPlace {
  const i = c.island;
  const own = i.sync_monitors ? undefined : i.per_monitor?.[monitor];
  return own ?? { edge: i.edge, align: i.align, offset_x: i.offset_x, side_pos: i.side_pos };
}

/** Parche que cambia la posición de la isla en `monitor` (o en todos si están sincronizados). */
export function placementPatch(c: AppConfig, monitor: string, p: Partial<IslandPlace>): ConfigPatch {
  if (c.island.sync_monitors) return { island: p };
  return { island: { per_monitor: { [monitor]: { ...placementOf(c, monitor), ...p } } } };
}
