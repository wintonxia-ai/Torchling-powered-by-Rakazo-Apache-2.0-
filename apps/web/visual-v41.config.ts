import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  testMatch: "visual-v41-layout-probe.spec.ts",
  workers: 1,
  timeout: 45000,
  use: { headless: true },
  maxFailures: 1,
});
