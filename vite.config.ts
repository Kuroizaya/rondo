import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "web",
  plugins: [react()],
  // Files instead of data: URLs, which the content security policy would block.
  build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: { "/api": "http://127.0.0.1:8095" } },
  test: { root: ".", include: ["test/**/*.test.ts"], testTimeout: 20_000, hookTimeout: 30_000 },
});
