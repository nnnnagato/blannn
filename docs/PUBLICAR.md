# Publicar una versión de blannn

Guía paso a paso. Se asume Windows, PowerShell y que el repositorio es `nnnnagato/blannn`
(si cambia el usuario o el nombre, actualiza `REPO` en `src/core/meta.ts` y los enlaces del README).

Regla de trabajo: nada se sube a GitHub hasta haberlo probado en local y dado el visto bueno.

## 1. Probar en local

```powershell
cd N:\proyectos\blannn
npm run doctor                     # verifica Node, Rust, C++ y WebView2
npm run dev                        # aplicación real con recarga en caliente
```

Lista de comprobación:

1. Música: reproducir algo en Spotify y en YouTube; el deslizador de volumen debe cambiar solo la aplicación que suena.
2. Cerrar apps: abrir Spotify o Discord, cerrar su ventana (queda en la bandeja), abrir la pestaña y cerrarla desde blannn.
3. Mezclador, Control y Estado funcionan; no existen las pestañas de Volumen, Clima, Claude ni Dispositivos.
3b. Escribir: en la pestaña Lanzador y en Ajustes > Barra de tareas > buscador se puede teclear; al terminar el foco vuelve a la app anterior.
3c. Ajustes: se abren y cierran con la animación desde la isla; con dos monitores, la isla se mueve de forma independiente en cada uno (y con *Misma posición en todas las pantallas* activo, a la vez).
3d. Orden: arrastrar una pestaña de la isla y comprobar que Ajustes > Módulos refleja el nuevo orden (y al revés).
4. El nuevo emblema aparece en el reposo de la isla, en Ajustes y en el icono de la bandeja.
5. Animaciones fluidas; con *Reducir movimiento* activado quedan desactivadas.
6. Memoria: `powershell -ExecutionPolicy Bypass -File scripts\measure-ram.ps1` (recién abierto, tras 2 minutos y con la pestaña Mezclador abierta). Debe quedar bajo 400 MB.

Para probar el instalador final:

```powershell
npm run build                      # genera target\release\bundle\nsis\blannn_0.2.0_x64-setup.exe
```

## 2. Comprobaciones previas a subir

```powershell
npm run typecheck
cargo test --manifest-path src-tauri/Cargo.toml
git status                         # no deben aparecer node_modules, dist ni target
```

## 3. Subir los cambios

El commit ya está hecho en la rama `v0.2.0` (main queda intacta hasta aprobar). Si hubo cambios después de probar:

```powershell
git add -A
git commit -m "descripcion corta del ajuste"
```

Subir la rama:

```powershell
git push -u origin v0.2.0
```

En GitHub aparecerá un aviso para abrir un Pull Request. Ábrelo, espera a que el flujo *CI* termine en verde y pulsa *Merge*.
Si prefieres no usar ramas: `git push origin main` desde `main`.

## 4. Publicar la versión descargable

Con los cambios ya en `main`:

```powershell
git checkout main
git pull
git tag v0.2.0
git push origin v0.2.0
```

1. En la pestaña **Actions** corre el flujo *Release* (10 a 15 minutos).
2. Al terminar en verde, en **Releases** hay un borrador con `blannn_0.2.0_x64-setup.exe` y el `.zip` portable.
3. Ábrelo, pulsa *Edit*, pega como notas la sección 0.2.0 de `CHANGELOG.md` y pulsa *Publish release*.

Si el flujo falla, abre el paso en rojo y copia el error.

## 5. Ajustes del repositorio (una sola vez)

En la página del repositorio, *About* (engranaje): descripción `Isla dinámica modular para Windows con bajo consumo de memoria` y los temas que prefieras.
Sin archivo de licencia, el código queda con todos los derechos reservados: nadie más puede reutilizarlo legalmente.

## 6. Versiones siguientes

1. Sube el número en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json` (los tres iguales) y ejecuta `npm install` y `cargo check --manifest-path src-tauri/Cargo.toml` para actualizar los lockfiles.
2. Repite los pasos 1 a 4 con el número nuevo.

Los usuarios verán el aviso en **Ajustes > Acerca de > Buscar actualizaciones**.
