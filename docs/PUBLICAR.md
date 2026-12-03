# Publicar blannn en GitHub (guía para el autor)

Esta guía asume Windows y que el repo se llamará `nnnnagato/blannn`
(si usas otro usuario/nombre, cambia `REPO` en `src/core/meta.ts`).

## 1. Una sola vez: preparar herramientas

1. Instala **Git**: https://git-scm.com/download/win (todo por defecto).
2. Abre PowerShell y configura tu identidad:
   ```powershell
   git config --global user.name  "nnnagato"
   git config --global user.email "TU_CORREO_DE_GITHUB"
   ```
3. Tienes que tener sesión en https://github.com. La primera vez que hagas `git push`, Windows abrirá una ventana para iniciar sesión en GitHub: acéptala.

## 2. Crear el repositorio vacío en GitHub

1. Entra a https://github.com/new
2. **Repository name:** `blannn`
3. **Description:** `Isla dinámica modular y ligera para Windows 10/11`
4. Marca **Public** (para que tus amigos descarguen sin cuenta).
5. **No marques** "Add a README", ni ".gitignore", ni "license" (el proyecto ya los trae).
6. Pulsa **Create repository**.

## 3. Subir el código (primer commit)

En PowerShell, dentro de la carpeta del proyecto:

```powershell
cd N:\proyectos\blannn
git init -b main
git add .
git status            # revisa: NO deben aparecer node_modules, dist ni src-tauri\target
git commit -m "blannn 0.1.0: isla dinamica modular para Windows"
git remote add origin https://github.com/nnnnagato/blannn.git
git push -u origin main
```

Cuando termine, recarga la página del repo: verás todos los archivos.

## 4. Publicar la versión descargable (instalador)

El instalador lo compila GitHub solo (workflow `.github/workflows/release.yml`) al crear una etiqueta `v…`:

```powershell
git tag v0.1.0
git push origin v0.1.0
```

1. En GitHub ve a la pestaña **Actions**: verás el workflow *Release* corriendo (tarda ~10–15 min la primera vez).
2. Cuando termine en verde, ve a **Releases** (columna derecha del repo). Habrá un **borrador** (*Draft*) con `blannn_0.1.0_x64-setup.exe` y el `.zip` portable.
3. Ábrelo → **Edit** → revisa el texto → **Publish release**.

Si el workflow falla, abre el paso en rojo, copia el error y pásamelo.

## 5. Actualizaciones futuras

```powershell
git add .
git commit -m "describe el cambio"
git push
```

Para una versión nueva: sube el número en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`, haz commit/push, y repite `git tag vX.Y.Z` + `git push origin vX.Y.Z`. Los usuarios verán el aviso en **Ajustes → Acerca de → Buscar actualizaciones**.

## Medir la RAM antes de publicar

Con blannn abierto, en PowerShell:

```powershell
cd N:\proyectos\blannn
powershell -ExecutionPolicy Bypass -File scripts\measure-ram.ps1
```

Imprime la memoria de blannn + sus procesos WebView2 y el total frente al límite de 400 MB. Mídelo (a) recién abierto, (b) tras 2 minutos en reposo, (c) con la isla abierta en la pestaña del mezclador.
