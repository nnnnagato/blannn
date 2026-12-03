import { defineConfig } from "vite";

// Config mínima: el frontend es TypeScript "vanilla" (sin framework) para
// mantener el consumo de RAM del WebView lo más bajo posible.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    target: "es2022",
    cssMinify: true,
    sourcemap: false,
    chunkSizeWarningLimit: 200,
  },
});
