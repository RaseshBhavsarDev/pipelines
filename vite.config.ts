import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  clearScreen: false,
  // fs.strict off: Vite mis-reads this folder name (it contains ":") and would 403 every file.
  // The dev server only listens on localhost and is never part of the shipped app.
  server: { port: 1420, strictPort: true, fs: { strict: false } },
  build: { target: "safari15", outDir: "dist" },
});
