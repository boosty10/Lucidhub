// Anti-alt checks shared by every hosted game. Raw IP addresses are never written down.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.ts";
import { updateSession, type SessionRow } from "../db.ts";
import {
  addFlag,
  allowIp,
  bindDevice,
  boundAccountForIp,
  deviceOwner,
  forceBindDevice,
  ipIsAllowlisted,
  ipSalt,
  platformSecuritySettings,
  recordIp,
  writeAudit,
} from "./store.ts";

export const DEVICE_COOKIE = "hub_device";

export const rateState = {
  max: config.loginRateLimit,
  windowMs: config.loginRateWindowMs,
};

const hits = new Map<string, number[]>();

export function resetRateState() {
  hits.clear();
  rateState.max = config.loginRateLimit;
  rateState.windowMs = config.loginRateWindowMs;
}

export function normalizeIp(ip: string | undefined | null): string {
  if (!ip) return "0.0.0.0";
  let value = String(ip).trim();
  if (value.startsWith("::ffff:")) value = value.slice(7);
  return value;
}

export function clientIp(req: FastifyRequest): string {
  if (config.trustProxy) return normalizeIp(req.ip);
  return normalizeIp(req.socket.remoteAddress || req.ip);
}

/** True when this IP has used up the login window. The caller should answer 429. */
export function loginLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((at) => now - at < rateState.windowMs);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > rateState.max;
}

export function rejectIfLoginLimited(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!loginLimited(clientIp(req))) return false;
  reply.code(429).send({ error: "rate" });
  return true;
}

export function hashIp(ip: string): string {
  return createHmac("sha256", ipSalt()).update(`ip:${normalizeIp(ip)}`).digest("hex");
}

export function signValue(value: string): string {
  const body = Buffer.from(value).toString("base64url");
  const sig = createHmac("sha256", ipSalt()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function unsignValue(raw: string | undefined): string | null {
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = createHmac("sha256", ipSalt()).update(body).digest("base64url");
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    return Buffer.from(body, "base64url").toString();
  } catch {
    return null;
  }
}

export function readDevice(req: FastifyRequest): string | null {
  return unsignValue(req.cookies[DEVICE_COOKIE]);
}

export function ensureDevice(req: FastifyRequest, reply: FastifyReply, forced?: string): string {
  const existing = readDevice(req);
  const id = forced || existing || randomBytes(16).toString("hex");
  if (forced || !existing) {
    reply.setCookie(DEVICE_COOKIE, signValue(id), {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: config.secureCookies,
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  return id;
}

const DISCORD_EPOCH = 1420070400000n;

export function snowflakeAgeDays(id: string): number {
  try {
    const ms = Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
    return (Date.now() - ms) / 86_400_000;
  } catch {
    return 0;
  }
}

export interface GateInput {
  ip: string;
  deviceId: string;
  ageDays: number;
  verified: boolean | null;
}

export function securityGate(user: { id: string; displayName: string }, info: GateInput) {
  const errors: string[] = [];
  const settings = platformSecuritySettings();
  if (settings.accountMinAgeDays > 0 && info.ageDays < settings.accountMinAgeDays) {
    addFlag({ type: "new_account", accountId: user.id, username: user.displayName, ageDays: Number(info.ageDays.toFixed(1)) });
    writeAudit({ id: user.id, name: user.displayName, role: "player" }, "flagged", "new_account");
    errors.push("age");
  }
  if (settings.requireVerifiedEmail && info.verified === false) {
    addFlag({ type: "unverified_email", accountId: user.id, username: user.displayName });
    writeAudit({ id: user.id, name: user.displayName, role: "player" }, "flagged", "unverified_email");
    errors.push("email");
  }
  const ipHash = hashIp(info.ip);
  const bound = boundAccountForIp(ipHash);
  if (bound && bound !== user.id && !ipIsAllowlisted(ipHash)) {
    addFlag({ type: "same_ip", accountId: user.id, username: user.displayName, ipHash });
    writeAudit({ id: user.id, name: user.displayName, role: "player" }, "flagged", "same_ip");
    errors.push("ip");
  }
  const device = deviceOwner(info.deviceId);
  if (device && device !== user.id) {
    addFlag({ type: "same_device", accountId: user.id, username: user.displayName, deviceId: info.deviceId });
    writeAudit({ id: user.id, name: user.displayName, role: "player" }, "flagged", "same_device");
    errors.push("device");
  }
  if (settings.vpnCheck) {
    // Intentionally empty. A VPN check can be wired here later; it must not call a paid API by default.
  }
  return { errors, ipHash };
}

export function rememberBindings(userId: string, info: GateInput, ipHash: string, errors: string[]) {
  if (!errors.includes("device")) bindDevice(info.deviceId, userId);
  if (!errors.includes("ip")) recordIp(ipHash, userId);
}

export function blockedList(row: SessionRow | null): string[] | null {
  if (!row?.blocked) return null;
  try {
    const parsed = JSON.parse(row.blocked) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

export function tokensMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function issueCsrf(row: SessionRow & { tokenHash: string }): string {
  if (row.csrf) return row.csrf;
  const csrf = randomBytes(16).toString("hex");
  updateSession(row.tokenHash, { csrf });
  row.csrf = csrf;
  return csrf;
}

export function approveSharedIp(ipHash: string, note: string, byName: string) {
  allowIp(ipHash, note, byName);
}

export function approveDevice(deviceId: string, discordId: string) {
  forceBindDevice(deviceId, discordId);
}
