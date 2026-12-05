# Vídeos e imágenes para las versiones (gratis)

Todo con herramientas gratuitas y sin marcas de agua.

## 1. Grabar

| Herramienta | Para qué | Notas |
|---|---|---|
| ShareX (getsharex.com) | Grabar pantalla a GIF o MP4 | Código abierto. `Ctrl+Shift+PrintScreen` graba una región; elige MP4 (H.264) en *Task settings > Screen recorder*. Descarga ffmpeg desde sus propios ajustes. |
| ScreenToGif (screentogif.com) | GIF cortos con edición cuadro a cuadro | Código abierto. Útil para animaciones de 3 a 8 segundos. |
| OBS Studio (obsproject.com) | Grabaciones largas o con varias escenas | Código abierto. |
| Xbox Game Bar (`Win+G`) | Captura rápida de una ventana | Viene con Windows 10/11. No graba el escritorio completo. |

Consejos: graba solo la región de la isla o la barra (por ejemplo 900x300), 30 fps, sin audio salvo que haga falta, y mueve el ratón despacio.

## 2. Reducir el peso

GitHub acepta vídeos de hasta 10 MB en cuentas gratuitas (100 MB en las de pago) y imágenes de hasta 10 MB. Con ffmpeg (gratuito):

```powershell
# MP4 ligero
ffmpeg -i entrada.mp4 -vf "scale=1280:-2,fps=30" -c:v libx264 -crf 28 -preset slow -an salida.mp4
# GIF ligero
ffmpeg -i entrada.mp4 -vf "fps=15,scale=800:-1:flags=lanczos" -loop 0 salida.gif
```

## 3. Subirlos a GitHub

No hace falta ningún alojamiento externo:

1. Abre el editor de la release (Releases > Draft a new release) o cualquier issue, pull request o README en edición.
2. Arrastra el `.mp4`, `.gif` o `.png` al cuadro de texto. GitHub lo sube y escribe una dirección `github.com/user-attachments/...`.
3. Publica. El vídeo se reproduce incrustado y las imágenes se ven en línea.

Para el README, edita el archivo en la web de GitHub, arrastra el vídeo, copia la línea generada y pégala donde la quieras.

## 4. Formato sugerido para las notas de cada versión

```
## Novedades
- Descripción breve de cada cambio, con su vídeo o imagen debajo.

## Correcciones
- ...

## Descarga
blannn_X.Y.Z_x64-setup.exe  (instalador)   ·   blannn-portable-vX.Y.Z.zip
```
