import path from "node:path";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid(), tailwindcss()],
  resolve: {
    // Solid ships separate server and browser builds; tests need the browser one.
    conditions: process.env.VITEST ? ["browser", "development"] : undefined,
    alias: {
      "~": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:7700",
        changeOrigin: true,
      },
      "/hook": {
        target: "http://localhost:7700",
        changeOrigin: true,
      },
      "/ws": {
        target: "http://localhost:7700",
        ws: true,
        changeOrigin: true,
      },
    },
  },
  test: {
    // Component tests opt into a DOM per file (`@vitest-environment happy-dom`).
    environment: "node",
    server: {
      deps: {
        inline: [
          /solid-js/,
          /@solidjs/,
          /@ui-sdk/,
          /@dschz/,
          /@tanstack/,
          /@formisch/,
          /@lucide/,
        ],
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
