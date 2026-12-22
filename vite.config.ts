import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./", // Resolve built assets beside index.html when Electron opens it via file://.
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173 },
});
