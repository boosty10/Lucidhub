import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Every test file gets its own in-memory database and never touches data/hub.db or Discord.
    env: {
      DB_PATH: ":memory:",
      DISCORD_BOT_TOKEN: "",
      ADMIN_DISCORD_IDS: "100",
      OWNER_DISCORD_ID: "1001",
      DEV_FAKE_LOGIN: "1",
      IP_HASH_SALT: "test-ip-salt",
      TRUST_PROXY: "1",
      ACCOUNT_MIN_AGE_DAYS: "30",
      LOGIN_RATE_LIMIT: "80",
      LOGIN_RATE_WINDOW_MS: "60000",
    },
  },
});
