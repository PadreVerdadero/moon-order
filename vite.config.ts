import path from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  root: "client",
  publicDir: "public",
  build: {
    outDir: path.resolve("dist"),
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      "@shared": path.resolve("shared"),
    },
  },
  server: {
    port: 8787,
    strictPort: true,
    host: true,
    proxy: {
      "/ws": {
        target: "http://127.0.0.1:8788",
        ws: true,
      },
    },
  },
});
