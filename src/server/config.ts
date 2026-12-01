import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../..");

const envFile = resolve(ROOT, ".env");
if (existsSync(envFile) && !process.env.VITEST) process.loadEnvFile(envFile);

const env = (name: string, fallback?: string): string => {
  const v = process.env[name]?.trim() || fallback;
  if (v === undefined) throw new Error(`Missing ${name} in .env (see .env.example and SETUP.md)`);
  return v;
};

/** Duck Race and dashboard admins when ADMIN_DISCORD_IDS is left empty. */
export const DEFAULT_ADMIN_DISCORD_IDS = ["275422867259260929", "356910723906928641"];

export function adminIdSet(raw: string | undefined): Set<string> {
  const value = raw?.trim() ? raw : DEFAULT_ADMIN_DISCORD_IDS.join(",");
  return new Set(value.split(",").map((id) => id.trim()).filter(Boolean));
}

const port = Number(env("PORT", "3100"));
const publicUrl = env("PUBLIC_URL", `http://localhost:${port}`).replace(/\/$/, "");
const dbPath = env("DB_PATH", "data/hub.db");

export const config = {
  port,
  /** Where you open the dashboard. Discord redirects back here after login. */
  publicUrl,
  secureCookies: publicUrl.startsWith("https://"),
  discord: {
    clientId: env("DISCORD_CLIENT_ID", ""),
    clientSecret: env("DISCORD_CLIENT_SECRET", ""),
    redirectUri: `${publicUrl}/auth/discord/callback`,
    botToken: env("DISCORD_BOT_TOKEN", ""),
  },
  adminDiscordIds: adminIdSet(process.env.ADMIN_DISCORD_IDS),
  /** First hosted-game owner. Empty falls back to the first ADMIN_DISCORD_IDS entry. */
  ownerDiscordId: env("OWNER_DISCORD_ID", ""),
  sessionDays: Number(env("SESSION_DAYS", "30")),
  keepAwake: env("KEEP_AWAKE", "true") === "true",
  dbPath: dbPath === ":memory:" ? dbPath : resolve(ROOT, dbPath),
  distDir: resolve(ROOT, "dist"),
  /** Salt for IP HMACs and the device cookie. Empty generates a salt stored in the database. */
  ipHashSalt: env("IP_HASH_SALT", ""),
  accountMinAgeDays: Number(env("ACCOUNT_MIN_AGE_DAYS", "30")),
  /** When true, the client IP is taken from X-Forwarded-For. Enable only behind a trusted proxy. */
  trustProxy: ["1", "true"].includes(env("TRUST_PROXY", "false")),
  loginRateLimit: Number(env("LOGIN_RATE_LIMIT", "10")),
  loginRateWindowMs: Number(env("LOGIN_RATE_WINDOW_MS", "60000")),
  /** Local preview accounts. Never enable on a public host. */
  devFakeLogin: env("DEV_FAKE_LOGIN", "") === "1",
  discordGuildId: env("DISCORD_GUILD_ID", ""),
  discordMinGuildDays: Number(env("DISCORD_MIN_GUILD_DAYS", "0")),
  requireVerifiedEmail: env("REQUIRE_VERIFIED_EMAIL", "") === "1",
  /** Optional hook. Off by default, and it does not call a paid VPN API. */
  vpnCheck: env("VPN_CHECK", "") === "1",
};

export const discordLoginConfigured = Boolean(config.discord.clientId && config.discord.clientSecret);
