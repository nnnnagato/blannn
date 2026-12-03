/** Color dominante aproximado ("r, g, b") de una imagen, para teñir el cristal. */
export function dominantColor(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 12;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return resolve(null);
        g.drawImage(img, 0, 0, 12, 12);
        const d = g.getImageData(0, 0, 12, 12).data;
        let r = 0, gr = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]);
          const mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const wt = 0.15 + (mx - mn) / 255; // favorece colores saturados
          r += d[i] * wt;
          gr += d[i + 1] * wt;
          b += d[i + 2] * wt;
          w += wt;
        }
        if (w === 0) return resolve(null);
        // Aviva el color y evita que quede demasiado oscuro.
        const f = (v: number) => Math.min(255, Math.round((v / w) * 1.15 + 18));
        resolve(`${f(r)}, ${f(gr)}, ${f(b)}`);
      } catch {
        resolve(null);
      } finally {
        img.src = "";
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
