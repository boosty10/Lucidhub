// Duck Race hub features: chat, casual rooms, standings, and database backups.
// Muting and deleting only affect lobby chat. They never ban or kick a Discord account.

import { randomBytes } from "node:crypto";
import { mkdirSync, statSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { db } from "../db.ts";
import { config, ROOT } from "../config.ts";
import { broadcast, fieldMembers, startRoster } from "./lobby.ts";
import { getModule } from "./registry.ts";
import { isStaff, roleOf } from "./roles.ts";
import { avatarUrl, getCosmetics, getGameSettings, getPlayUser, sanitizeName, writeAudit, type AuditActor, type PlayUser } from "./store.ts";
import type { RunPlayer, SettingValues } from "./types.ts";

const COLORS = ["sunshine", "apricot", "coral", "cherry", "mint", "seafoam", "sky", "blueberry", "lavender", "grape", "blush", "cocoa", "ink", "snow"];
const ACCESSORIES = ["top-hat", "crown", "sunglasses", "cowboy-hat", "party-hat", "bow", "headphones", "pirate-hat", "santa-hat", "chain", "wizard-hat", "halo"];

export const chatRate = { max: 8, windowMs: 10_000 };
const chatHits = new Map<string, number[]>();

export function resetFeatureState() {
  chatHits.clear();
  chatRate.max = 8;
  chatRate.windowMs = 10_000;
}

function chatLimited(discordId: string) {
  const now = Date.now();
  const recent = (chatHits.get(discordId) ?? []).filter((at) => now - at < chatRate.windowMs);
  recent.push(now);
  chatHits.set(discordId, recent);
  return recent.length > chatRate.max;
}

interface EventSql {
  id: string;
  title: string | null;
  seed: number | null;
  status: string;
  champion: string | null;
  champion_id: string | null;
  started_at: number;
  finished_at: number | null;
  payload_json: string;
  casual: number;
  room_code: string | null;
}

function eventsFor(gameId: string): EventSql[] {
  return db
    .prepare(
      `SELECT id, title, seed, status, champion, champion_id, started_at, finished_at, payload_json, casual, room_code
       FROM play_events WHERE game_id = ? ORDER BY started_at DESC`,
    )
    .all(gameId) as unknown as EventSql[];
}

function payloadOf(raw: string): { names?: string[]; players?: { id: string; name: string }[]; looks?: unknown; settings?: SettingValues; seed?: number } {
  try {
    return JSON.parse(raw) as ReturnType<typeof payloadOf>;
  } catch {
    return {};
  }
}

export function gameStats(gameId: string) {
  const members = fieldMembers(gameId);
  const online = members.filter((member) => !member.bot && member.connected).length;
  const signedUp = (db.prepare(`SELECT COUNT(*) AS n FROM play_users`).get() as { n: number }).n;
  const counted = eventsFor(gameId).filter((row) => row.casual !== 1);
  const finished = counted.filter((row) => row.status === "finished" && row.champion);
  return {
    online,
    inLobby: members.length,
    signedUp,
    racesPlayed: finished.length,
    championsCrowned: new Set(finished.map((row) => row.champion_id || row.champion)).size,
  };
}

export interface Standing {
  id: string;
  name: string;
  wins: number;
  races: number;
  winRate: number;
  streak: number;
  lastWinAt: number | null;
}

export function standings(gameId: string): Standing[] {
  const rows = eventsFor(gameId).filter((row) => row.casual !== 1 && row.status === "finished");
  const byId = new Map<string, Standing & { recent: boolean[] }>();
  const chronological = [...rows].reverse();
  for (const row of chronological) {
    const players = payloadOf(row.payload_json).players ?? [];
    const seen = new Set<string>();
    for (const player of players) {
      if (!player?.id || seen.has(player.id)) continue;
      seen.add(player.id);
      const entry = byId.get(player.id) ?? { id: player.id, name: player.name, wins: 0, races: 0, winRate: 0, streak: 0, lastWinAt: null, recent: [] };
      entry.name = player.name || entry.name;
      entry.races += 1;
      const winnerId = row.champion_id || players.find((entry) => entry.name === row.champion)?.id || null;
      const won = winnerId ? player.id === winnerId : player.name === row.champion;
      if (won) {
        entry.wins += 1;
        entry.lastWinAt = row.finished_at;
      }
      entry.recent.push(won);
      byId.set(player.id, entry);
    }
  }
  return [...byId.values()]
    .map((entry) => {
      let streak = 0;
      for (let i = entry.recent.length - 1; i >= 0; i--) {
        if (!entry.recent[i]) break;
        streak += 1;
      }
      return {
        id: entry.id,
        name: entry.name,
        wins: entry.wins,
        races: entry.races,
        winRate: entry.races ? Math.round((entry.wins / entry.races) * 100) : 0,
        streak,
        lastWinAt: entry.lastWinAt,
      };
    })
    .sort((a, b) => b.wins - a.wins || b.winRate - a.winRate || a.name.localeCompare(b.name));
}

export function currentChampion(gameId: string) {
  const row = eventsFor(gameId).find((item) => item.casual !== 1 && item.status === "finished" && item.champion);
  if (!row?.champion) return null;
  const players = payloadOf(row.payload_json).players ?? [];
  const winner = players.find((player) => player.id === row.champion_id) ?? players.find((player) => player.name === row.champion);
  const board = standings(gameId);
  const standing = board.find((item) => item.id === winner?.id || item.name === row.champion);
  return {
    name: winner?.name ?? row.champion,
    id: winner?.id ?? null,
    eventId: row.id,
    title: row.title,
    at: row.finished_at,
    wins: standing?.wins ?? 1,
    winRate: standing?.winRate ?? 100,
    streak: standing?.streak ?? 1,
  };
}

export function archive(gameId: string, limit = 24) {
  return eventsFor(gameId)
    .filter((row) => row.casual !== 1)
    .slice(0, limit)
    .map((row) => {
      const payload = payloadOf(row.payload_json);
      const settings = payload.settings ?? {};
      return {
        id: row.id,
        title: row.title,
        seed: row.seed,
        status: row.status === "finished" ? "completed" : row.status,
        champion: row.champion,
        registered: payload.players?.length ?? payload.names?.length ?? 0,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        groups: settings.groups ?? 0,
        finalMode: settings.finalMode ?? "brawl",
        hazards: settings.hazards !== false,
      };
    });
}

export function hubSnapshot(gameId: string) {
  const live = fieldMembers(gameId);
  const stats = gameStats(gameId);
  return {
    stats,
    nextEvent: {
      title: String(getGameSettings(gameId, getModule(gameId)?.manifest.settings ?? []).title ?? "Duck Race"),
      inLobby: live.length,
      ready: live.filter((member) => member.ready).length,
    },
    champion: currentChampion(gameId),
    leaders: standings(gameId).slice(0, 12),
    archive: archive(gameId, 12),
  };
}

export function publicStanding(row: Standing) {
  const user = getPlayUser(row.id);
  const wins = row.wins;
  const badges = [
    wins > 0 ? "champion" : null,
    row.streak >= 2 ? "streak" : null,
    row.races >= 5 && row.winRate >= 40 ? "oracle" : null,
    user && Date.now() - user.updatedAt < 3 * 86_400_000 && row.races <= 1 ? "new" : null,
  ].filter(Boolean);
  return {
    ...row,
    avatar: avatarUrl(row.id, user?.avatar ?? null),
    badges,
    staff: isStaff(row.id),
  };
}

function badgesFor(gameId: string, discordId: string, name: string) {
  const board = standings(gameId).find((row) => row.id === discordId);
  const user = getPlayUser(discordId);
  const list: string[] = [];
  if ((board?.wins ?? 0) > 0 || currentChampion(gameId)?.id === discordId) list.push("champion");
  if ((board?.streak ?? 0) >= 2) list.push("streak");
  if (isStaff(discordId)) list.push("staff");
  const fresh = !board || board.races === 0;
  const young = user?.accountCreatedAt != null && Date.now() - user.accountCreatedAt < 14 * 86_400_000;
  if (fresh || young) list.push("new");
  return { badges: list, name };
}

export function canAccessChat(gameId: string, room: string, discordId: string) {
  if (!room || room === "main") return true;
  const roomRow = readRoom(room);
  if (!roomRow || roomRow.gameId !== gameId) return false;
  return membersOf(room).some((member) => member.discord_id === discordId);
}

export function listChat(gameId: string, room = "main", limit = 80) {
  const rows = db
    .prepare(
      `SELECT id, discord_id, username, body, at FROM play_chat
       WHERE game_id = ? AND room_code = ? AND deleted = 0 ORDER BY id DESC LIMIT ?`,
    )
    .all(gameId, room, limit) as { id: number; discord_id: string; username: string; body: string; at: number }[];
  return rows.reverse().map((row) => {
    const marks = badgesFor(gameId, row.discord_id, row.username);
    const user = getPlayUser(row.discord_id);
    return {
      id: row.id,
      discordId: row.discord_id,
      username: row.username,
      body: row.body,
      at: row.at,
      avatar: avatarUrl(row.discord_id, user?.avatar ?? null),
      badges: marks.badges,
      role: roleOf(row.discord_id),
    };
  });
}

export function postChat(gameId: string, user: PlayUser, text: string, room = "main") {
  if (!canAccessChat(gameId, room, user.discordId)) return { error: "not_member", status: 403 as const };
  const muted = db.prepare(`SELECT 1 AS n FROM play_chat_mutes WHERE game_id = ? AND discord_id = ?`).get(gameId, user.discordId) as { n: number } | undefined;
  if (muted) return { error: "muted", status: 403 as const };
  if (chatLimited(user.discordId)) return { error: "rate", status: 429 as const };
  const body = String(text ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, 240);
  if (!body) return { error: "empty", status: 400 as const };
  const at = Date.now();
  const info = db.prepare(`INSERT INTO play_chat (game_id, room_code, discord_id, username, body, at, deleted) VALUES (?, ?, ?, ?, ?, ?, 0)`).run(
    gameId,
    room,
    user.discordId,
    user.displayName,
    body,
    at,
  );
  const message = {
    id: Number(info.lastInsertRowid),
    discordId: user.discordId,
    username: user.displayName,
    body,
    at,
    avatar: avatarUrl(user.discordId, user.avatar),
    badges: badgesFor(gameId, user.discordId, user.displayName).badges,
    role: roleOf(user.discordId),
  };
  if (room === "main") broadcast(gameId, "chat", { message });
  return { message };
}

export function deleteChat(gameId: string, id: number, actor: AuditActor) {
  const row = db.prepare(`SELECT id FROM play_chat WHERE id = ? AND game_id = ? AND deleted = 0`).get(id, gameId) as { id: number } | undefined;
  if (!row) return false;
  db.prepare(`UPDATE play_chat SET deleted = 1 WHERE id = ?`).run(id);
  writeAudit(actor, "chat_delete", String(id), gameId, true);
  broadcast(gameId, "chat", { removed: id });
  return true;
}

export function muteChat(gameId: string, discordId: string, actor: AuditActor, muted = true) {
  if (!muted) {
    db.prepare(`DELETE FROM play_chat_mutes WHERE game_id = ? AND discord_id = ?`).run(gameId, discordId);
    writeAudit(actor, "chat_unmute", discordId, gameId, true);
    return { ok: true as const, muted: false as const };
  }
  if (roleOf(discordId) === "owner") return { error: "cannot_mute_owner", status: 403 as const };
  db.prepare(
    `INSERT INTO play_chat_mutes (game_id, discord_id, muted_by, at) VALUES (?, ?, ?, ?)
     ON CONFLICT(game_id, discord_id) DO UPDATE SET muted_by = excluded.muted_by, at = excluded.at`,
  ).run(gameId, discordId, actor.id, Date.now());
  writeAudit(actor, "chat_mute", discordId, gameId, true);
  return { ok: true as const };
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function roomTag(gameId: string) {
  const explicit = getModule(gameId)?.manifest.roomPrefix;
  const raw = explicit || (gameId === "duck-race" ? "DUCK" : gameId.split("-")[0] || "ROOM");
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "ROOM";
}

function roomCode(gameId: string) {
  const bytes = randomBytes(4);
  let tail = "";
  for (let i = 0; i < 4; i++) tail += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  return `${roomTag(gameId)}-${tail}`;
}

export interface RoomRow {
  code: string;
  gameId: string;
  hostId: string;
  kind: "practice" | "private";
  seats: number;
  speed: string;
  skill: string;
  botCount: number;
  fillBots: boolean;
  status: string;
  createdAt: number;
  runId: string | null;
}

function readRoom(code: string): RoomRow | null {
  const row = db
    .prepare(`SELECT code, game_id, host_id, kind, seats, speed, skill, bot_count, fill_bots, status, created_at, run_id FROM play_rooms WHERE code = ?`)
    .get(code) as
    | {
        code: string;
        game_id: string;
        host_id: string;
        kind: "practice" | "private";
        seats: number;
        speed: string;
        skill: string;
        bot_count: number;
        fill_bots: number;
        status: string;
        created_at: number;
        run_id: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    code: row.code,
    gameId: row.game_id,
    hostId: row.host_id,
    kind: row.kind,
    seats: row.seats,
    speed: row.speed,
    skill: row.skill,
    botCount: row.bot_count,
    fillBots: row.fill_bots === 1,
    status: row.status,
    createdAt: row.created_at,
    runId: row.run_id,
  };
}

function membersOf(code: string) {
  return db.prepare(`SELECT discord_id, display_name FROM play_room_members WHERE code = ?`).all(code) as { discord_id: string; display_name: string }[];
}

function playerFromUser(discordId: string, displayName: string, username: string): RunPlayer {
  const cosmetics = getCosmetics(discordId, "duck-race");
  return {
    id: discordId,
    username,
    displayName,
    raceName: displayName,
    cosmetics: {
      colorId: typeof cosmetics.colorId === "string" ? cosmetics.colorId : "sunshine",
      accessoryId: typeof cosmetics.accessoryId === "string" ? cosmetics.accessoryId : "none",
    },
    ready: true,
    role: roleOf(discordId),
  };
}

function botPlayer(index: number, skill: string): RunPlayer {
  const color = COLORS[index % COLORS.length] ?? "sunshine";
  const accessory = ACCESSORIES[index % ACCESSORIES.length] ?? "crown";
  return {
    id: `bot-${index + 1}`,
    username: `bot${index + 1}`,
    displayName: `Bot ${index + 1}`,
    raceName: `Bot ${index + 1}`,
    cosmetics: { colorId: color, accessoryId: accessory, skill },
    ready: true,
    role: "player",
    bot: true,
  };
}

function roomSettings(gameId: string, room: RoomRow): SettingValues {
  const settings = { ...getGameSettings(gameId, getModule(gameId)?.manifest.settings ?? []) };
  if (room.skill === "easy") settings.chaos = "low";
  if (room.skill === "hard") settings.chaos = "high";
  if (room.skill === "normal") settings.chaos = "normal";
  settings.speed = room.speed;
  return settings;
}

export function createRoom(
  gameId: string,
  host: PlayUser,
  input: { kind?: string; seats?: number; speed?: string; skill?: string; botCount?: number; fillBots?: boolean },
) {
  const mod = getModule(gameId);
  if (!mod) return { error: "unknown_game", status: 404 as const };
  const kind = input.kind === "practice" ? "practice" : "private";
  const hardCap = Math.min(32, mod.manifest.maxPlayers);
  const seats = Math.max(2, Math.min(hardCap, Number(input.seats) || Math.min(8, hardCap)));
  const speed = ["slow", "normal", "fast"].includes(String(input.speed)) ? String(input.speed) : "normal";
  const skill = ["easy", "normal", "hard"].includes(String(input.skill)) ? String(input.skill) : "normal";
  const botCount = Math.max(0, Math.min(seats - 1, Number(input.botCount) || (kind === "practice" ? 7 : 0)));
  const fillBots = kind === "private" ? Boolean(input.fillBots) : false;
  let code = roomCode(gameId);
  while (readRoom(code)) code = roomCode(gameId);
  db.prepare(
    `INSERT INTO play_rooms (code, game_id, host_id, kind, seats, speed, skill, bot_count, fill_bots, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
  ).run(code, gameId, host.discordId, kind, seats, speed, skill, botCount, fillBots ? 1 : 0, Date.now());
  db.prepare(`INSERT INTO play_room_members (code, discord_id, display_name) VALUES (?, ?, ?)`).run(code, host.discordId, host.displayName);
  const room = readRoom(code)!;
  if (kind === "practice") {
    const started = startRoom(gameId, host, code);
    if ("error" in started) return started;
    return { room, race: started };
  }
  return { room };
}

export function joinRoom(gameId: string, user: PlayUser, code: string) {
  const room = readRoom(code.trim().toUpperCase());
  if (!room || room.gameId !== gameId) return { error: "not_found", status: 404 as const };
  if (room.status !== "open") return { error: "closed", status: 409 as const };
  const members = membersOf(room.code);
  if (!members.some((member) => member.discord_id === user.discordId)) {
    if (members.length >= room.seats) return { error: "full", status: 409 as const };
    db.prepare(`INSERT INTO play_room_members (code, discord_id, display_name) VALUES (?, ?, ?)`).run(room.code, user.discordId, user.displayName);
  }
  return { room, members: membersOf(room.code) };
}

export function startRoom(gameId: string, host: PlayUser, code: string) {
  const room = readRoom(code.trim().toUpperCase());
  if (!room || room.gameId !== gameId) return { error: "not_found", status: 404 as const };
  if (room.hostId !== host.discordId) return { error: "forbidden", status: 403 as const };
  if (room.status !== "open" && room.kind !== "practice") return { error: "closed", status: 409 as const };
  const humans = membersOf(room.code).map((member) => {
    const user = getPlayUser(member.discord_id);
    return playerFromUser(member.discord_id, sanitizeName(member.display_name, "Duck"), user?.username ?? member.display_name);
  });
  let botsNeeded = room.botCount;
  if (room.fillBots) botsNeeded = Math.max(botsNeeded, room.seats - humans.length);
  botsNeeded = Math.max(0, Math.min(room.seats - humans.length, botsNeeded));
  const players = [...humans, ...Array.from({ length: botsNeeded }, (_, index) => botPlayer(index, room.skill))];
  const unique = new Map<string, RunPlayer>();
  for (const player of players) {
    let name = player.raceName;
    let n = 2;
    while ([...unique.values()].some((other) => other.raceName.toLowerCase() === name.toLowerCase())) name = `${player.displayName} ${n++}`.slice(0, 24);
    unique.set(player.id, { ...player, raceName: name });
  }
  const roster = [...unique.values()];
  const started = startRoster(gameId, { id: host.discordId, name: host.displayName, role: roleOf(host.discordId) }, roster, {
    casual: true,
    roomCode: room.code,
    settings: roomSettings(gameId, room),
    announce: false,
  });
  if ("error" in started) return started;
  db.prepare(`UPDATE play_rooms SET status = 'running', run_id = ? WHERE code = ?`).run(started.id, room.code);
  broadcast(gameId, "room", { code: room.code, runId: started.id });
  return { ...started, code: room.code, speed: room.speed, casual: true, runId: started.id };
}

/** A finished or abandoned deal should leave Live Now. The run id stays on the row. */
export function endRoomRun(runId: string) {
  db.prepare(`UPDATE play_rooms SET status = 'ended' WHERE run_id = ? AND status = 'running'`).run(runId);
}

export function describeRoom(gameId: string, code: string, viewerId: string) {
  const room = readRoom(code.trim().toUpperCase());
  if (!room || room.gameId !== gameId) return null;
  const members = membersOf(room.code).map((member) => {
    const user = getPlayUser(member.discord_id);
    return { id: member.discord_id, displayName: member.display_name, avatar: avatarUrl(member.discord_id, user?.avatar ?? null), host: member.discord_id === room.hostId };
  });
  return { ...room, members, youAreHost: room.hostId === viewerId, youAreMember: members.some((member) => member.id === viewerId) };
}

export function getStoredRun(gameId: string, id: string) {
  const row = db
    .prepare(`SELECT id, title, seed, status, champion, payload_json, casual, started_at FROM play_events WHERE game_id = ? AND id = ?`)
    .get(gameId, id) as { id: string; title: string | null; seed: number | null; status: string; champion: string | null; payload_json: string; casual: number; started_at: number } | undefined;
  if (!row) return null;
  const payload = payloadOf(row.payload_json);
  return {
    id: row.id,
    seed: row.seed ?? payload.seed ?? 0,
    names: payload.names ?? [],
    players: (payload.players ?? []).map((player) => ({ id: player.id, name: player.name })),
    title: row.title ?? "Duck Race",
    startedAt: row.started_at,
    paused: false,
    looks: payload.looks,
    finalMode: payload.settings?.finalMode,
    hazards: payload.settings?.hazards,
    events: payload.settings?.events,
    chaos: payload.settings?.chaos,
    cheerEnabled: payload.settings?.cheer,
    groups: payload.settings?.groups,
    luckyLosers: payload.settings?.luckyLosers,
    replay: true,
    champion: row.champion,
    casual: row.casual === 1,
    status: row.status,
  };
}

function backupFolder() {
  const dir = config.dbPath === ":memory:" ? resolve("/tmp", "jflohub-backups") : resolve(ROOT, "data", "backups");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function createBackup(note: string, automatic: boolean) {
  const dir = backupFolder();
  const file = resolve(dir, `hub-${Date.now()}-${randomBytes(3).toString("hex")}.db`);
  const escaped = file.replaceAll("'", "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  const bytes = statSync(file).size;
  const info = db.prepare(`INSERT INTO play_backups (at, path, note, automatic, bytes) VALUES (?, ?, ?, ?, ?)`).run(Date.now(), file, note, automatic ? 1 : 0, bytes);
  const extras = db.prepare(`SELECT id, path FROM play_backups ORDER BY id DESC`).all() as { id: number; path: string }[];
  if (extras.length > 14) {
    const drop = extras.slice(14);
    const remove = db.prepare(`DELETE FROM play_backups WHERE id = ?`);
    for (const row of drop) {
      remove.run(row.id);
      try {
        unlinkSync(row.path);
      } catch {
        /* already gone */
      }
    }
  }
  return { id: Number(info.lastInsertRowid), at: Date.now(), note, automatic, bytes, path: file };
}

export function listBackups() {
  return (db.prepare(`SELECT id, at, note, automatic, bytes FROM play_backups ORDER BY id DESC LIMIT 14`).all() as {
    id: number;
    at: number;
    note: string | null;
    automatic: number;
    bytes: number;
  }[]).map((row) => ({ id: row.id, at: row.at, note: row.note, automatic: row.automatic === 1, bytes: row.bytes }));
}

export function backupFile(id: number) {
  const row = db.prepare(`SELECT path FROM play_backups WHERE id = ?`).get(id) as { path: string } | undefined;
  if (!row) return null;
  const folder = backupFolder();
  const path = resolve(row.path);
  if (!path.startsWith(folder)) return null;
  return path;
}

export function ensureDailyBackup() {
  const latest = db.prepare(`SELECT at FROM play_backups WHERE automatic = 1 ORDER BY id DESC LIMIT 1`).get() as { at: number } | undefined;
  if (latest && Date.now() - latest.at < 86_400_000) return null;
  return createBackup("daily", true);
}
