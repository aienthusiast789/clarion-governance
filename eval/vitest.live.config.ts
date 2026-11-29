import { defineConfig } from "vitest/config";
import path from "path";

// Separate from the main config on purpose: no database setup, and the main
// test setup would delete ANTHROPIC_API_KEY.
export default defineConfig({
  test: { include: ["eval/clarity_live.test.ts"] },
  resolve: { alias: { "@": path.resolve(__dirname, "..") } },
});
