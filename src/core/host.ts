import type { ConfigStore } from "./config";
import type { RegionHub } from "./regions";
import type { OverlayInfo } from "./types";

/** Lo que cada superficie (isla, dock, lateral) necesita saber de su ventana. */
export interface Host {
  hub: RegionHub;
  config: ConfigStore;
  /** Datos de la ventana/monitor actual (se reasigna si cambian los monitores). */
  info: OverlayInfo;
}
