# Cambios

## 0.2.0

### Nuevo
- **Lanzador:** busca cualquier programa del menú Inicio y lo abre con Enter. El botón *Anclar* lo deja fijo en la barra de tareas.
- **Portapapeles:** historial de lo copiado.
- **Orden libre de módulos:** se reordenan arrastrando las pestañas en la isla o desde Ajustes > Módulos, con animaciones de resorte.
- **Isla por monitor:** cada monitor guarda su propia posición (arriba, izquierda o derecha); un interruptor permite usar la misma en todos.
- **Ajustes se abre desde la isla:** la ventana nace con la forma de la isla, se estira hasta su tamaño y vuelve a ella al cerrarse.
- Escritura en los buscadores (lanzador y Ajustes) mediante activación temporal de la ventana.

### Rediseño
- Isla, barra de tareas y Ajustes con un lenguaje único: superficies negras en la isla y la barra, marfil o grafito cálido en Ajustes, títulos serif y animaciones de resorte (interruptores, selectores, cambio de página, desplazamiento).
- Ajustes reducido a lo esencial: sin tarjetas ni textos de ayuda, iconos de línea y menos opciones por página.
- El emblema se ve en tema oscuro.

### Eliminado
- Módulo de Claude, y las pestañas de Volumen, Clima y Dispositivos inalámbricos.

### Mejoras internas
- Configuración: nuevos campos `module_order`, `island.sync_monitors` e `island.per_monitor`; los campos antiguos se ignoran.
- La carpeta de compilación pasa a `target\` en la raíz (evita avisos EBUSY de `tauri dev`).
- La interfaz tolera un backend más antiguo que no envíe campos nuevos.
