// SQLite tables for hosted games. Separate from the external-game `events` table on purpose:
// those rows mirror Poker Night and the like; these rows are lobbies the hub itself runs.

import { randomBytes } from "node:crypto";
import { audit as hubAudit, db } from "../db.ts";
import { config } from "../config.ts";
import type { SettingField, SettingValues } from "./types.ts";

db.exec(`
  CREATE TABLE IF NOT EXISTS play_users (
    discord_id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    global_name TEXT,
    avatar TEXT,
    display_name TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    account_created_at INTEGER,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS play_cosmetics (
    discord_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    data_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (discord_id, game_id)
  );

  CREATE TABLE IF NOT EXISTS play_staff (
    discord_id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin', 'mod')),
    granted_by TEXT,
    granted_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS play_settings (
    game_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (game_id, key)
  );

  CREATE TABLE IF NOT EXISTS play_events (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    title TEXT,
    seed INTEGER,
    status TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    results_json TEXT,
    champion TEXT,
    started_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS play_events_game ON play_events(game_id, started_at);

  CREATE TABLE IF NOT EXISTS play_audit (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    actor_id TEXT,
    actor_name TEXT,
    actor_role TEXT,
    game_id TEXT,
    action TEXT NOT NULL,
    detail TEXT
  );

  CREATE TABLE IF NOT EXISTS play_flags (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    account_id TEXT NOT NULL,
    username TEXT,
    game_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    at INTEGER NOT NULL,
    ip_hash TEXT,
    device_id TEXT,
    age_days REAL,
    note TEXT
  );

  CREATE TABLE IF NOT EXISTS play_ip_binds (
    ip_hash TEXT PRIMARY KEY,
    discord_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS play_ip_allowlist (
    ip_hash TEXT PRIMARY KEY,
    note TEXT,
    at INTEGER NOT NULL,
    by_name TEXT
  );

  CREATE TABLE IF NOT EXISTS play_device_binds (
    device_id TEXT PRIMARY KEY,
    discord_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS play_chat (
    id INTEGER PRIMARY KEY,
    game_id TEXT NOT NULL,
    room_code TEXT NOT NULL DEFAULT 'main',
    discord_id TEXT NOT NULL,
    username TEXT NOT NULL,
    body TEXT NOT NULL,
    at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS play_chat_game ON play_chat(game_id, room_code, id);

  CREATE TABLE IF NOT EXISTS play_chat_mutes (
    game_id TEXT NOT NULL,
    discord_id TEXT NOT NULL,
    muted_by TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (game_id, discord_id)
  );

  CREATE TABLE IF NOT EXISTS play_rooms (
    code TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    host_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    seats INTEGER NOT NULL,
    speed TEXT NOT NULL,
    skill TEXT NOT NULL,
    bot_count INTEGER NOT NULL DEFAULT 0,
    fill_bots INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS play_room_members (
    code TEXT NOT NULL,
    discord_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    PRIMARY KEY (code, discord_id)
  );

  CREATE TABLE IF NOT EXISTS play_backups (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    path TEXT NOT NULL,
    note TEXT,
    automatic INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0
  );
`);

function addPlayColumn(table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((col) => col.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addPlayColumn("play_events", "casual", "INTEGER NOT NULL DEFAULT 0");
addPlayColumn("play_events", "room_code", "TEXT");
addPlayColumn("play_events", "champion_id", "TEXT");
addPlayColumn("play_rooms", "run_id", "TEXT");

export interface PlayUser {
  discordId: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  displayName: string;
  verified: boolean;
  accountCreatedAt: number | null;
  updatedAt: number;
}

interface UserSql {
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  display_name: string;
  verified: number;
  account_created_at: number | null;
  updated_at: number;
}

function toUser(row: UserSql): PlayUser {
  return {
    discordId: row.discord_id,
    username: row.username,
    globalName: row.global_name,
    avatar: row.avatar,
    displayName: row.display_name,
    verified: row.verified === 1,
    accountCreatedAt: row.account_created_at,
    updatedAt: row.updated_at,
  };
}

const userById = db.prepare(`SELECT * FROM play_users WHERE discord_id = ?`);
const insertUser = db.prepare(
  `INSERT INTO play_users (discord_id, username, global_name, avatar, display_name, verified, account_created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);
const updateUser = db.prepare(
  `UPDATE play_users SET username = ?, global_name = ?, avatar = ?, display_name = ?, verified = ?, account_created_at = ?, updated_at = ? WHERE discord_id = ?`,
);

export function sanitizeName(name: unknown, fallback: string): string {
  const clean = String(name ?? "")
    .replace(/[\u0000-\u001f<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
  return clean || fallback;
}

/** A display label that is unique in `used`. The suffix is kept inside the 24-character cap, so a full-length name cannot spin forever. */
export function uniqueLabel(base: string, used: Set<string>, max = 24) {
  const root = (base || "Player").slice(0, max);
  let name = root;
  let n = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` ${n++}`;
    const stem = root.slice(0, Math.max(1, max - suffix.length));
    name = `${stem}${suffix}`.slice(0, max);
    if (n > max * 4) break;
  }
  used.add(name.toLowerCase());
  return name;
}

export function getPlayUser(discordId: string): PlayUser | null {
  const row = userById.get(discordId) as UserSql | undefined;
  return row ? toUser(row) : null;
}

export function upsertPlayUser(profile: {
  id: string;
  username?: string;
  globalName?: string | null;
  avatar?: string | null;
  verified?: boolean;
  accountCreatedAt?: number | null;
  displayName?: string;
}): PlayUser {
  const prev = getPlayUser(profile.id);
  const username = profile.username || prev?.username || "duck";
  const globalName = profile.globalName ?? prev?.globalName ?? username;
  const displayName = profile.displayName
    ? sanitizeName(profile.displayName, globalName || username)
    : prev?.displayName || sanitizeName(globalName || username, "Duck");
  const avatar = profile.avatar === undefined ? (prev?.avatar ?? null) : profile.avatar;
  const verified = profile.verified ?? prev?.verified ?? false;
  const accountCreatedAt = profile.accountCreatedAt ?? prev?.accountCreatedAt ?? null;
  const now = Date.now();
  if (!prev) insertUser.run(profile.id, username, globalName, avatar, displayName, verified ? 1 : 0, accountCreatedAt, now);
  else updateUser.run(username, globalName, avatar, displayName, verified ? 1 : 0, accountCreatedAt, now, profile.id);
  return getPlayUser(profile.id)!;
}

export function avatarUrl(id: string, avatar: string | null): string {
  if (avatar) return `https://cdn.discordapp.com/avatars/${id}/${avatar}.png?size=128`;
  let idx = 0;
  try {
    idx = Number((BigInt(id || "0") >> 22n) % 6n);
  } catch {
    idx = 0;
  }
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
}

const cosmeticGet = db.prepare(`SELECT data_json FROM play_cosmetics WHERE discord_id = ? AND game_id = ?`);
const cosmeticUpsert = db.prepare(
  `INSERT INTO play_cosmetics (discord_id, game_id, data_json, updated_at) VALUES (?, ?, ?, ?)
   ON CONFLICT(discord_id, game_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
);
const cosmeticAll = db.prepare(`SELECT discord_id, data_json FROM play_cosmetics WHERE game_id = ?`);

export function getCosmetics(discordId: string, gameId: string): Record<string, unknown> {
  const row = cosmeticGet.get(discordId, gameId) as { data_json: string } | undefined;
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.data_json) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function saveCosmetics(discordId: string, gameId: string, data: Record<string, unknown>) {
  cosmeticUpsert.run(discordId, gameId, JSON.stringify(data), Date.now());
}

export function cosmeticsMap(gameId: string): Map<string, Record<string, unknown>> {
  const rows = cosmeticAll.all(gameId) as { discord_id: string; data_json: string }[];
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    try {
      map.set(row.discord_id, JSON.parse(row.data_json) as Record<string, unknown>);
    } catch {
      map.set(row.discord_id, {});
    }
  }
  return map;
}

export function allPlayUsers(): PlayUser[] {
  return (db.prepare(`SELECT * FROM play_users`).all() as unknown as UserSql[]).map(toUser);
}

const settingGet = db.prepare(`SELECT value FROM play_settings WHERE game_id = ? AND key = ?`);
const settingUpsert = db.prepare(
  `INSERT INTO play_settings (game_id, key, value) VALUES (?, ?, ?)
   ON CONFLICT(game_id, key) DO UPDATE SET value = excluded.value`,
);

export const PLATFORM_SETTINGS = "_platform";

export function getRawSetting(gameId: string, key: string): string | null {
  const row = settingGet.get(gameId, key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setRawSetting(gameId: string, key: string, value: string) {
  settingUpsert.run(gameId, key, value);
}

export function ipSalt(): string {
  if (config.ipHashSalt) return config.ipHashSalt;
  const existing = getRawSetting(PLATFORM_SETTINGS, "ip_hash_salt");
  if (existing) return existing;
  const generated = randomBytes(32).toString("hex");
  setRawSetting(PLATFORM_SETTINGS, "ip_hash_salt", generated);
  console.warn("[play] IP_HASH_SALT is not set. A salt was generated and stored in the database. Set IP_HASH_SALT in production.");
  return generated;
}

export function platformSecuritySettings() {
  const age = getRawSetting(PLATFORM_SETTINGS, "accountMinAgeDays");
  const email = getRawSetting(PLATFORM_SETTINGS, "requireVerifiedEmail");
  const guild = getRawSetting(PLATFORM_SETTINGS, "minGuildDays");
  return {
    accountMinAgeDays: age == null ? config.accountMinAgeDays : Number(age),
    requireVerifiedEmail: email == null ? config.requireVerifiedEmail : email === "true",
    minGuildDays: guild == null ? config.discordMinGuildDays : Number(guild),
    vpnCheck: config.vpnCheck,
  };
}

export function savePlatformSecurity(patch: { accountMinAgeDays?: number; requireVerifiedEmail?: boolean; minGuildDays?: number }) {
  if (patch.accountMinAgeDays != null) setRawSetting(PLATFORM_SETTINGS, "accountMinAgeDays", String(Math.max(0, Math.min(3650, patch.accountMinAgeDays))));
  if (patch.requireVerifiedEmail !== undefined) setRawSetting(PLATFORM_SETTINGS, "requireVerifiedEmail", patch.requireVerifiedEmail ? "true" : "false");
  if (patch.minGuildDays != null) setRawSetting(PLATFORM_SETTINGS, "minGuildDays", String(Math.max(0, Math.min(3650, patch.minGuildDays))));
}

export function getGameSettings(gameId: string, fields: SettingField[]): SettingValues {
  const out: SettingValues = {};
  for (const field of fields) {
    const raw = getRawSetting(gameId, field.key);
    if (raw == null) out[field.key] = field.default;
    else if (field.type === "boolean") out[field.key] = raw === "true" || raw === "1";
    else if (field.type === "number") out[field.key] = Number(raw);
    else out[field.key] = raw;
  }
  return out;
}

export function saveGameSettings(gameId: string, fields: SettingField[], patch: Record<string, unknown>): SettingValues {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  for (const [key, value] of Object.entries(patch)) {
    const field = byKey.get(key);
    if (!field) continue;
    if (field.type === "boolean") setRawSetting(gameId, key, value ? "true" : "false");
    else if (field.type === "number") {
      const n = Math.max(field.min ?? -1e9, Math.min(field.max ?? 1e9, Number(value) || 0));
      setRawSetting(gameId, key, String(n));
    } else if (field.type === "select") {
      const allowed = new Set((field.options ?? []).map((option) => option.value));
      if (allowed.has(String(value))) setRawSetting(gameId, key, String(value));
    } else setRawSetting(gameId, key, sanitizeName(value, String(field.default)).slice(0, field.maxLength ?? 80) || String(field.default));
  }
  // Branding and title use their own length limits; sanitizeName caps at 24, so text fields that
  // allow more are written again from the raw string when maxLength > 24.
  for (const field of fields) {
    if (field.type !== "text" || patch[field.key] === undefined) continue;
    const max = field.maxLength ?? 80;
    const clean = String(patch[field.key] ?? "")
      .replace(/[\u0000-\u001f<>]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
    setRawSetting(gameId, field.key, clean);
  }
  return getGameSettings(gameId, fields);
}

const insertEvent = db.prepare(
  `INSERT INTO play_events (id, game_id, title, seed, status, payload_json, started_at, casual, room_code) VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?)`,
);
const finishEventStmt = db.prepare(
  `UPDATE play_events SET status = 'finished', champion = ?, champion_id = ?, results_json = ?, finished_at = ? WHERE id = ? AND status != 'finished'`,
);
const cancelEventStmt = db.prepare(`UPDATE play_events SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'running'`);

export function insertPlayEvent(
  gameId: string,
  run: { id: string; title: string; seed: number; names: string[]; startedAt: number },
  payload: unknown,
  opts: { casual?: boolean; roomCode?: string | null } = {},
) {
  insertEvent.run(run.id, gameId, run.title, run.seed, JSON.stringify(payload), run.startedAt, opts.casual ? 1 : 0, opts.roomCode ?? null);
}

export function finishPlayEvent(id: string, champion: string, championId: string | null, results: unknown) {
  const info = finishEventStmt.run(champion, championId, JSON.stringify(results), Date.now(), id);
  return Number(info.changes) > 0;
}

export function eventRow(gameId: string, id: string) {
  return db.prepare(`SELECT status, champion, champion_id FROM play_events WHERE game_id = ? AND id = ?`).get(gameId, id) as
    | { status: string; champion: string | null; champion_id: string | null }
    | undefined;
}

export function cancelPlayEvent(id: string) {
  cancelEventStmt.run(Date.now(), id);
}

export interface HistoryRow {
  id: string;
  gameId: string;
  title: string | null;
  seed: number | null;
  status: string;
  champion: string | null;
  startedAt: number;
  finishedAt: number | null;
  names: string[];
  results: unknown[];
}

export function listHistory(gameId: string, limit = 50): HistoryRow[] {
  const rows = db
    .prepare(`SELECT id, game_id, title, seed, status, champion, started_at, finished_at, payload_json, results_json FROM play_events WHERE game_id = ? ORDER BY started_at DESC LIMIT ?`)
    .all(gameId, limit) as {
    id: string;
    game_id: string;
    title: string | null;
    seed: number | null;
    status: string;
    champion: string | null;
    started_at: number;
    finished_at: number | null;
    payload_json: string;
    results_json: string | null;
  }[];
  return rows.map((row) => {
    let names: string[] = [];
    try {
      const payload = JSON.parse(row.payload_json) as { names?: string[] };
      names = Array.isArray(payload.names) ? payload.names : [];
    } catch {
      names = [];
    }
    let results: unknown[] = [];
    try {
      const parsed = row.results_json ? (JSON.parse(row.results_json) as unknown) : [];
      results = Array.isArray(parsed) ? parsed : [];
    } catch {
      results = [];
    }
    return {
      id: row.id,
      gameId: row.game_id,
      title: row.title,
      seed: row.seed,
      status: row.status,
      champion: row.champion,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      names,
      results,
    };
  });
}

export interface AuditActor {
  id: string;
  name: string;
  role: string;
}

const insertAudit = db.prepare(`INSERT INTO play_audit (at, actor_id, actor_name, actor_role, game_id, action, detail) VALUES (?, ?, ?, ?, ?, ?, ?)`);

export function writeAudit(actor: AuditActor | null, action: string, detail?: string, gameId?: string | null, mirror = false) {
  insertAudit.run(Date.now(), actor?.id ?? null, actor?.name ?? null, actor?.role ?? null, gameId ?? null, action, detail ?? null);
  if (mirror) hubAudit(actor?.name ?? "player", `play ${action}`, detail);
}

export function listAudit(query: { q?: string; offset: number; limit: number }) {
  const rows = db
    .prepare(`SELECT id, at, actor_id, actor_name, actor_role, game_id, action, detail FROM play_audit ORDER BY id DESC LIMIT 500`)
    .all() as {
    id: number;
    at: number;
    actor_id: string | null;
    actor_name: string | null;
    actor_role: string | null;
    game_id: string | null;
    action: string;
    detail: string | null;
  }[];
  const q = (query.q ?? "").toLowerCase();
  const filtered = q
    ? rows.filter((row) => `${row.action} ${row.detail ?? ""} ${row.actor_name ?? ""}`.toLowerCase().includes(q))
    : rows;
  const page = filtered.slice(query.offset, query.offset + query.limit);
  return {
    total: filtered.length,
    offset: query.offset,
    limit: query.limit,
    entries: page.map((row) => ({
      id: row.id,
      at: row.at,
      gameId: row.game_id,
      action: row.action,
      detail: row.detail ?? "",
      actor: row.actor_id ? { id: row.actor_id, name: row.actor_name, role: row.actor_role } : null,
    })),
  };
}

export interface FlagInput {
  type: string;
  accountId: string;
  username: string;
  gameId?: string | null;
  ipHash?: string;
  deviceId?: string;
  ageDays?: number;
}

const insertFlag = db.prepare(
  `INSERT INTO play_flags (id, type, account_id, username, game_id, status, at, ip_hash, device_id, age_days) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
);

export function addFlag(input: FlagInput) {
  const id = randomBytes(6).toString("hex");
  insertFlag.run(id, input.type, input.accountId, input.username, input.gameId ?? null, Date.now(), input.ipHash ?? null, input.deviceId ?? null, input.ageDays ?? null);
  return id;
}

const flagById = db.prepare(`SELECT * FROM play_flags WHERE id = ?`);
const setFlagStatus = db.prepare(`UPDATE play_flags SET status = ?, note = COALESCE(?, note) WHERE id = ?`);

export interface FlagRow {
  id: string;
  type: string;
  accountId: string;
  username: string | null;
  gameId: string | null;
  status: string;
  at: number;
  ipHash: string | null;
  deviceId: string | null;
  ageDays: number | null;
  note: string | null;
}

function toFlag(row: {
  id: string;
  type: string;
  account_id: string;
  username: string | null;
  game_id: string | null;
  status: string;
  at: number;
  ip_hash: string | null;
  device_id: string | null;
  age_days: number | null;
  note: string | null;
}): FlagRow {
  return {
    id: row.id,
    type: row.type,
    accountId: row.account_id,
    username: row.username,
    gameId: row.game_id,
    status: row.status,
    at: row.at,
    ipHash: row.ip_hash,
    deviceId: row.device_id,
    ageDays: row.age_days,
    note: row.note,
  };
}

export function getFlag(id: string): FlagRow | null {
  const row = flagById.get(id) as Parameters<typeof toFlag>[0] | undefined;
  return row ? toFlag(row) : null;
}

export function updateFlag(id: string, status: string, note?: string) {
  setFlagStatus.run(status, note ?? null, id);
}

export function listFlags(query: { status?: string; q?: string; offset: number; limit: number }) {
  const rows = (db.prepare(`SELECT * FROM play_flags ORDER BY at DESC LIMIT 400`).all() as Parameters<typeof toFlag>[0][]).map(toFlag);
  const status = query.status && query.status !== "all" ? query.status : "";
  const q = (query.q ?? "").toLowerCase();
  const filtered = rows.filter((flag) => {
    if (status && flag.status !== status) return false;
    if (!q) return true;
    return `${flag.type} ${flag.username ?? ""} ${flag.accountId}`.toLowerCase().includes(q);
  });
  return { total: filtered.length, offset: query.offset, limit: query.limit, flags: filtered.slice(query.offset, query.offset + query.limit) };
}

export function pendingFlagCount() {
  return (db.prepare(`SELECT COUNT(*) AS n FROM play_flags WHERE status = 'pending'`).get() as { n: number }).n;
}

const ipBindGet = db.prepare(`SELECT discord_id FROM play_ip_binds WHERE ip_hash = ?`);
const ipBindInsert = db.prepare(`INSERT INTO play_ip_binds (ip_hash, discord_id) VALUES (?, ?) ON CONFLICT(ip_hash) DO NOTHING`);
const allowGet = db.prepare(`SELECT ip_hash FROM play_ip_allowlist WHERE ip_hash = ?`);
const allowInsert = db.prepare(`INSERT INTO play_ip_allowlist (ip_hash, note, at, by_name) VALUES (?, ?, ?, ?) ON CONFLICT(ip_hash) DO NOTHING`);
const deviceGet = db.prepare(`SELECT discord_id FROM play_device_binds WHERE device_id = ?`);
const deviceUpsert = db.prepare(`INSERT INTO play_device_binds (device_id, discord_id) VALUES (?, ?) ON CONFLICT(device_id) DO UPDATE SET discord_id = excluded.discord_id`);

export function boundAccountForIp(ipHash: string): string | null {
  const row = ipBindGet.get(ipHash) as { discord_id: string } | undefined;
  return row?.discord_id ?? null;
}

export function ipIsAllowlisted(ipHash: string): boolean {
  return Boolean(allowGet.get(ipHash));
}

export function recordIp(ipHash: string, discordId: string) {
  ipBindInsert.run(ipHash, discordId);
}

export function allowIp(ipHash: string, note: string, byName: string) {
  allowInsert.run(ipHash, note, Date.now(), byName);
}

export function listAllowlist() {
  return db.prepare(`SELECT ip_hash, note, at, by_name FROM play_ip_allowlist ORDER BY at DESC`).all() as {
    ip_hash: string;
    note: string | null;
    at: number;
    by_name: string | null;
  }[];
}

export function removeAllowlistPrefix(prefix: string) {
  const rows = listAllowlist();
  const drop = db.prepare(`DELETE FROM play_ip_allowlist WHERE ip_hash = ?`);
  for (const row of rows) if (row.ip_hash.startsWith(prefix)) drop.run(row.ip_hash);
}

export function deviceOwner(deviceId: string): string | null {
  const row = deviceGet.get(deviceId) as { discord_id: string } | undefined;
  return row?.discord_id ?? null;
}

export function bindDevice(deviceId: string, discordId: string) {
  if (!deviceOwner(deviceId)) deviceUpsert.run(deviceId, discordId);
}

export function forceBindDevice(deviceId: string, discordId: string) {
  deviceUpsert.run(deviceId, discordId);
}

const staffAll = db.prepare(`SELECT discord_id, role FROM play_staff`);
const staffRole = db.prepare(`SELECT role FROM play_staff WHERE discord_id = ?`);
const staffDelete = db.prepare(`DELETE FROM play_staff WHERE discord_id = ?`);
const staffInsert = db.prepare(`INSERT INTO play_staff (discord_id, role, granted_by, granted_at) VALUES (?, ?, ?, ?)`);

export function storedStaffRole(discordId: string): "admin" | "mod" | null {
  const row = staffRole.get(discordId) as { role: "admin" | "mod" } | undefined;
  return row?.role ?? null;
}

export function listStoredStaff(): { discordId: string; role: "admin" | "mod" }[] {
  return (staffAll.all() as { discord_id: string; role: "admin" | "mod" }[]).map((row) => ({ discordId: row.discord_id, role: row.role }));
}

export function setStoredStaff(discordId: string, role: "admin" | "mod" | "player", grantedBy: string) {
  staffDelete.run(discordId);
  if (role === "admin" || role === "mod") staffInsert.run(discordId, role, grantedBy, Date.now());
}

export function countUsers(discordId: string) {
  return (db.prepare(`SELECT COUNT(*) AS n FROM play_users WHERE discord_id = ?`).get(discordId) as { n: number }).n;
}

export function countCosmetics(discordId: string, gameId: string) {
  return (db.prepare(`SELECT COUNT(*) AS n FROM play_cosmetics WHERE discord_id = ? AND game_id = ?`).get(discordId, gameId) as { n: number }).n;
}
