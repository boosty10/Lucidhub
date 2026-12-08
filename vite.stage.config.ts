import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The 3D island is its own bundle. The dashboard build never imports it.
// The hub serves dist/stage at /play/stage/, which `npm run dev` already proxies.
export default defineConfig({
  plugins: [react()],
  base: "/play/stage/",
  build: {
    outDir: resolve("dist/stage"),
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: resolve("src/stage/shell.html"),
      output: {
        entryFileNames: "mount.js",
        chunkFileNames: "chunks/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
});
