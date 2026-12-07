// One Discord login for the dashboard and every hosted game.
// ADMIN_DISCORD_IDS still gates the dashboard. Everyone else lands in Play.

import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AdminInfo } from "../shared/protocol.ts";
import { config, discordLoginConfigured } from "./config.ts";
import {
  clearBlockedSessions,
  createSession,
  deleteOtherSessions,
  deleteSession,
  findSession,
  findSessionRow,
  updateSession,
  type Admin,
  type SessionExtras,
  type SessionRow,
} from "./db.ts";
import { completePlayLogin, blockedLanding } from "./platform/login.ts";
import { isHubAdmin } from "./platform/roles.ts";
import { clientIp, ensureDevice, rejectIfLoginLimited, snowflakeAgeDays } from "./platform/security.ts";
import { getCosmetics, platformSecuritySettings, saveCosmetics, upsertPlayUser } from "./platform/store.ts";

const SESSION_COOKIE = "hub_sid";
const STATE_COOKIE = "hub_oauth_state";
const NEXT_COOKIE = "hub_oauth_next";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

const cookieOpts = {
  path: "/",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: config.secureCookies,
};

export interface SessionWithHash extends SessionRow {
  tokenHash: string;
}

const endHooks: ((discordId: string) => void)[] = [];

export function onSessionEnd(fn: (discordId: string) => void) {
  endHooks.push(fn);
}

/** The signed-in admin for a request, or null. Removing someone from ADMIN_DISCORD_IDS locks them out of the dashboard at once. */
export function adminFromRequest(req: FastifyRequest): Admin | null {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return null;
  const admin = findSession(hash(token));
  return admin && config.adminDiscordIds.has(admin.discordId) ? admin : null;
}

export function sessionFromRequest(req: FastifyRequest): SessionWithHash | null {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = hash(token);
  const row = findSessionRow(tokenHash);
  return row ? { ...row, tokenHash } : null;
}

function cookieValue(header: string | undefined, name: string) {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

/** The Discord session on a raw Cookie header. Used by Colyseus, which does not see Fastify's cookie parser. */
export function sessionFromCookieHeader(header: string | undefined): SessionWithHash | null {
  const token = cookieValue(header, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = hash(token);
  const row = findSessionRow(tokenHash);
  return row ? { ...row, tokenHash } : null;
}

export function requireAdmin(req: FastifyRequest, reply: FastifyReply): Admin | null {
  const admin = adminFromRequest(req);
  if (!admin) reply.code(401).send({ error: "not_signed_in" });
  return admin;
}

function publicAdmin(a: Admin): AdminInfo {
  return {
    discordId: a.discordId,
    username: a.username,
    avatarUrl: a.avatar
      ? `https://cdn.discordapp.com/avatars/${a.discordId}/${a.avatar}.png?size=128`
      : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(a.discordId) >> 22n) % 6n)}.png`,
  };
}

interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  verified?: boolean;
}

export function safeNext(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value === "lobby") return "/ducks/lobby";
  if (value === "admin") return "/ducks/admin";
  if (value === "duck") return "/ducks";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("\0") || value.length > 200) return null;
  return value;
}

/** Signs someone in and returns the cookie token. `rotate` drops their older sessions. */
export function startSession(admin: Admin, extras?: SessionExtras & { rotate?: boolean }) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hash(token);
  const expiresAt = Date.now() + config.sessionDays * 86_400_000;
  createSession(tokenHash, admin, expiresAt, {
    csrf: extras?.csrf,
    blocked: extras?.blocked,
    ipHash: extras?.ipHash,
    deviceId: extras?.deviceId,
    devIp: extras?.devIp,
  });
  if (extras?.rotate) deleteOtherSessions(admin.discordId, tokenHash);
  return { token, expiresAt, tokenHash };
}

function setSessionCookie(reply: FastifyReply, token: string, expiresAt: number) {
  reply.setCookie(SESSION_COOKIE, token, { ...cookieOpts, expires: new Date(expiresAt) });
}

const DEV_PRESETS = [
  { id: "1001", username: "host", globalName: "Host", colorId: "sunshine", accessoryId: "crown" },
  { id: "1002", username: "maya", globalName: "Maya", colorId: "cherry", accessoryId: "sunglasses" },
  { id: "1003", username: "rico", globalName: "Rico", colorId: "mint", accessoryId: "cowboy-hat" },
  { id: "1004", username: "priya", globalName: "Priya", colorId: "grape", accessoryId: "halo" },
  { id: "1005", username: "leo", globalName: "Leo", colorId: "ink", accessoryId: "top-hat" },
  { id: "1006", username: "sage", globalName: "Sage", colorId: "seafoam", accessoryId: "party-hat" },
  { id: "1007", username: "ada", globalName: "Ada", colorId: "sky", accessoryId: "wizard-hat" },
  { id: "1008", username: "mo", globalName: "Mo", colorId: "cocoa", accessoryId: "bow" },
];

export function registerAuthRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { next?: string } }>("/auth/discord", async (req, reply) => {
    if (rejectIfLoginLimited(req, reply)) return;
    if (!discordLoginConfigured) return reply.redirect("/?error=not_configured");
    const state = randomBytes(16).toString("hex");
    reply.setCookie(STATE_COOKIE, state, { ...cookieOpts, maxAge: 600 });
    const next = safeNext(req.query.next);
    if (next) reply.setCookie(NEXT_COOKIE, next, { ...cookieOpts, maxAge: 600 });
    else reply.clearCookie(NEXT_COOKIE, { path: "/" });
    const scopes = ["identify"];
    const security = platformSecuritySettings();
    if (security.requireVerifiedEmail) scopes.push("email");
    if (config.discordGuildId) scopes.push("guilds", "guilds.members.read");
    const params = new URLSearchParams({
      response_type: "code",
      client_id: config.discord.clientId,
      scope: scopes.join(" "),
      redirect_uri: config.discord.redirectUri,
      state,
      prompt: "none",
    });
    return reply.redirect(`https://discord.com/oauth2/authorize?${params}`);
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/auth/discord/callback", async (req, reply) => {
    if (rejectIfLoginLimited(req, reply)) return;
    const { code, state, error } = req.query;
    const expected = req.cookies[STATE_COOKIE];
    const next = safeNext(req.cookies[NEXT_COOKIE]);
    reply.clearCookie(STATE_COOKIE, { path: "/" });
    reply.clearCookie(NEXT_COOKIE, { path: "/" });
    if (error) return reply.redirect("/?error=cancelled");
    if (!code || !state || state !== expected) return reply.redirect("/?error=login_failed");

    let user: DiscordUser;
    let accessToken = "";
    try {
      const exchanged = await fetchDiscordUser(code);
      user = exchanged.user;
      accessToken = exchanged.accessToken;
    } catch (err) {
      req.log.error(err, "Discord login failed");
      return reply.redirect("/?error=login_failed");
    }
    if (config.discordGuildId) {
      const allowed = await guildAllowed(accessToken, user.id);
      if (allowed === "guild") return reply.redirect("/play?error=guild");
      if (allowed === "guildage") return reply.redirect("/play?error=guildage");
    }

    const playUser = upsertPlayUser({
      id: user.id,
      username: user.username,
      globalName: user.global_name,
      avatar: user.avatar,
      verified: user.verified,
      accountCreatedAt: Date.now() - snowflakeAgeDays(user.id) * 86_400_000,
    });
    const deviceId = ensureDevice(req, reply);
    const done = completePlayLogin(
      playUser.discordId,
      { ip: clientIp(req), deviceId, ageDays: snowflakeAgeDays(user.id), verified: user.verified ?? null },
      next,
      null,
    );
    const admin = { discordId: user.id, username: user.global_name || user.username, avatar: user.avatar };
    const { token, expiresAt } = startSession(admin, { ...done.extras, rotate: true });
    setSessionCookie(reply, token, expiresAt);
    if (done.blocked.length) return reply.redirect(blockedLanding(done.joinedGame, done.blocked[0] ?? "age"));
    if (isHubAdmin(user.id)) console.log(`[auth] ${user.username} signed in to the dashboard`);
    else console.log(`[auth] ${user.username} signed in`);
    if (next) return reply.redirect(next);
    return reply.redirect(isHubAdmin(user.id) ? "/" : "/play");
  });

  if (config.devFakeLogin) {
    app.get<{ Querystring: { id?: string; next?: string; ip?: string; device?: string; ageDays?: string; verified?: string } }>("/auth/dev", async (req, reply) => {
      if (rejectIfLoginLimited(req, reply)) return;
      const preset = DEV_PRESETS.find((item) => item.id === String(req.query.id || "1001"));
      const id = String(req.query.id || preset?.id || "1001");
      const ageDays = req.query.ageDays != null && req.query.ageDays !== "" ? Number(req.query.ageDays) : 400;
      const verified = req.query.verified !== "0";
      const playUser = upsertPlayUser({
        id,
        username: preset?.username || `player${id}`,
        globalName: preset?.globalName || `Player ${id}`,
        avatar: null,
        verified,
        accountCreatedAt: Date.now() - ageDays * 86_400_000,
      });
      if (preset && Object.keys(getCosmetics(id, "duck-race")).length === 0) {
        saveCosmetics(id, "duck-race", { colorId: preset.colorId, accessoryId: preset.accessoryId });
      }
      const ip = req.query.ip || `dev:${id}`;
      const deviceId = ensureDevice(req, reply, req.query.device ? String(req.query.device) : undefined);
      const next = safeNext(req.query.next) ?? "/ducks";
      const done = completePlayLogin(playUser.discordId, { ip, deviceId, ageDays, verified }, next, ip);
      const { token, expiresAt } = startSession(
        { discordId: id, username: playUser.displayName, avatar: null },
        { ...done.extras, rotate: true },
      );
      setSessionCookie(reply, token, expiresAt);
      if (done.blocked.length) return reply.redirect(blockedLanding(done.joinedGame, done.blocked[0] ?? "age"));
      return reply.redirect(next);
    });
  }

  app.post("/auth/logout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    const row = token ? findSessionRow(hash(token)) : null;
    if (token) deleteSession(hash(token));
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    if (row) for (const fn of endHooks) fn(row.discordId);
    return { ok: true };
  });

  app.get("/api/me", async (req, reply) => {
    const admin = adminFromRequest(req);
    if (!admin) return reply.code(401).send({ error: "not_signed_in", discordConfigured: discordLoginConfigured });
    return publicAdmin(admin);
  });
}

export function refreshSession(row: SessionWithHash, extras: SessionExtras) {
  updateSession(row.tokenHash, extras);
}

export function unblockAccount(discordId: string) {
  clearBlockedSessions(discordId);
}

async function fetchDiscordUser(code: string): Promise<{ user: DiscordUser; accessToken: string }> {
  const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${config.discord.clientId}:${config.discord.clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: config.discord.redirectUri }),
  });
  if (!tokenRes.ok) throw new Error(`Token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const userRes = await fetch("https://discord.com/api/users/@me", { headers: { Authorization: `Bearer ${access_token}` } });
  if (!userRes.ok) throw new Error(`Fetching Discord user failed: ${userRes.status}`);
  return { user: (await userRes.json()) as DiscordUser, accessToken: access_token };
}

async function guildAllowed(accessToken: string, _userId: string): Promise<"ok" | "guild" | "guildage"> {
  const gRes = await fetch("https://discord.com/api/users/@me/guilds", { headers: { Authorization: `Bearer ${accessToken}` } });
  const guilds = (await gRes.json()) as { id?: string }[];
  if (!Array.isArray(guilds) || !guilds.some((guild) => String(guild.id) === config.discordGuildId)) return "guild";
  const minDays = platformSecuritySettings().minGuildDays;
  if (minDays <= 0) return "ok";
  const memRes = await fetch(`https://discord.com/api/users/@me/guilds/${config.discordGuildId}/member`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const mem = (await memRes.json()) as { joined_at?: string };
  const joined = mem.joined_at ? (Date.now() - new Date(mem.joined_at).getTime()) / 86_400_000 : 0;
  return joined < minDays ? "guildage" : "ok";
}
