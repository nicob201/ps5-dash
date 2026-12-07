import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  base: "/ps5-dash/", // served at https://nicob201.github.io/ps5-dash/
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [react()],
});
