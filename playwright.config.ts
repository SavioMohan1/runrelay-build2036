import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./smoke",
  use: {
    baseURL: "http://127.0.0.1:3216",
    viewport: { width: 1440, height: 940 },
    launchOptions: { executablePath: process.env.RUNRELAY_SMOKE_BROWSER },
  },
  webServer: {
    command: "npm run start -- --port 3216",
    url: "http://127.0.0.1:3216",
    env: { GEMINI_API_KEY: "" },
    reuseExistingServer: false,
  },
});
