// In-memory lobby for every hosted game. One Discord account is one seat.
// "Remove" only drops that seat. It never bans or kicks anyone from Discord.

import type { WebSocket } from "ws";
import { getModule } from "./registry.ts";
import { isAdmin, roleOf } from "./roles.ts";
import {
  allPlayUsers,
  avatarUrl,
  cancelPlayEvent,
  cosmeticsMap,
  eventRow,
  finishPlayEvent,
  getCosmetics,
  getGameSettings,
  getPlayUser,
  insertPlayEvent,
  upsertPlayUser,
  saveCosmetics,
  sanitizeName,
  writeAudit,
  type AuditActor,
} from "./store.ts";
import { isRunError, type PublicMember, type RunPlayer, type RunRecord } from "./types.ts";

interface Presence {
  ready: boolean;
  connected: boolean;
  lastSeen: number;
  spectator: boolean;
}

interface LobbyMeta {
  locked: boolean;
  cap: number;
  revision: number;
}

export interface BotPlayer {
  id: string;
  username: string;
  displayName: string;
  cosmetics: Record<string, unknown>;
  ready: boolean;
  bot: true;
}

interface Diff {
  op: string;
  id?: string;
  member?: PublicMember;
}

const lobbies = new Map<string, Map<string, Presence>>();
const metas = new Map<string, LobbyMeta>();
const runs = new Map<string, RunRecord | null>();
const runsById = new Map<string, RunRecord>();
const kicked = new Map<string, Set<string>>();
/** Generation of the current lobby/event. A soft remove only applies to this generation. */
const eventGeneration = new Map<string, number>();
const droppedAt = new Map<string, Map<string, number>>();
const bots = new Map<string, Map<string, BotPlayer>>();
const sockets = new Map<string, Map<string, Set<WebSocket>>>();
const pending = new Map<string, Diff[]>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function mapOf<T>(store: Map<string, T>, gameId: string, create: () => T): T {
  let value = store.get(gameId);
  if (!value) {
    value = create();
    store.set(gameId, value);
  }
  return value;
}

const lobbyOf = (gameId: string) => mapOf(lobbies, gameId, () => new Map<string, Presence>());
const metaOf = (gameId: string) => mapOf(metas, gameId, (): LobbyMeta => ({ locked: false, cap: 0, revision: 0 }));
const kickedOf = (gameId: string) => mapOf(kicked, gameId, () => new Set<string>());
const generationOf = (gameId: string) => eventGeneration.get(gameId) ?? 0;

function droppedNow(gameId: string, discordId: string) {
  return droppedAt.get(gameId)?.get(discordId) === generationOf(gameId);
}

export function bumpEvent(gameId: string) {
  eventGeneration.set(gameId, generationOf(gameId) + 1);
}
const botsOf = (gameId: string) => mapOf(bots, gameId, () => new Map<string, BotPlayer>());
const socketsOf = (gameId: string) => mapOf(sockets, gameId, () => new Map<string, Set<WebSocket>>());

function look(cosmetics: Record<string, unknown> | undefined) {
  const colorId = typeof cosmetics?.colorId === "string" ? cosmetics.colorId : "sunshine";
  const accessoryId = typeof cosmetics?.accessoryId === "string" ? cosmetics.accessoryId : "none";
  return { colorId, accessoryId };
}

export function fieldMembers(gameId: string): PublicMember[] {
  const members: PublicMember[] = [];
  const seen = new Set<string>();
  const cosmetics = cosmeticsMap(gameId);
  const users = new Map(allPlayUsers().map((user) => [user.discordId, user]));
  const banished = kickedOf(gameId);
  for (const [id, presence] of lobbyOf(gameId)) {
    if (presence.spectator || banished.has(id)) continue;
    const user = users.get(id);
    if (!user) continue;
    members.push(memberFromUser(user.discordId, user.username, user.displayName, user.avatar, cosmetics.get(id), presence, false));
    seen.add(id);
  }
  for (const [id, bot] of botsOf(gameId)) {
    if (seen.has(id) || banished.has(id)) continue;
    members.push(memberFromUser(id, bot.username, bot.displayName, null, bot.cosmetics, { ready: bot.ready, connected: true, lastSeen: Date.now(), spectator: false }, true));
  }
  members.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return members;
}

function memberFromUser(
  id: string,
  username: string,
  displayName: string,
  avatar: string | null,
  cosmetics: Record<string, unknown> | undefined,
  presence: Presence,
  bot: boolean,
): PublicMember {
  const colors = look(cosmetics);
  const role = bot ? "player" : roleOf(id);
  return {
    id,
    username,
    displayName,
    avatar: avatarUrl(id, avatar),
    colorId: colors.colorId,
    accessoryId: colors.accessoryId,
    ready: presence.ready,
    connected: presence.connected,
    spectator: presence.spectator,
    role,
    isAdmin: bot ? false : isAdmin(id),
    bot: bot || undefined,
  };
}

export function publicMember(gameId: string, discordId: string): PublicMember | null {
  return fieldMembers(gameId).find((member) => member.id === discordId) ?? memberForAccount(gameId, discordId);
}

export function memberForAccount(gameId: string, discordId: string): PublicMember | null {
  const user = getPlayUser(discordId);
  if (!user) return null;
  const presence = lobbyOf(gameId).get(discordId) ?? { ready: false, connected: false, lastSeen: 0, spectator: false };
  return memberFromUser(discordId, user.username, user.displayName, user.avatar, getCosmetics(discordId, gameId), presence, false);
}

export function lobbySnapshot(gameId: string) {
  const mod = getModule(gameId);
  const members = fieldMembers(gameId);
  const meta = metaOf(gameId);
  const run = runs.get(gameId) ?? null;
  const summary = run
    ? { id: run.id, startedAt: run.startedAt, ...(mod?.manifest.concealSeed ? {} : { seed: run.seed }), paused: !!run.paused }
    : null;
  return {
    members,
    readyCount: members.filter((member) => member.ready).length,
    total: members.length,
    locked: meta.locked,
    cap: meta.cap,
    revision: meta.revision,
    race: summary,
    run: summary,
    settings: mod ? getGameSettings(gameId, mod.manifest.settings) : {},
  };
}

function send(gameId: string, payload: unknown) {
  const msg = JSON.stringify(payload);
  for (const set of socketsOf(gameId).values()) {
    for (const ws of set) if (ws.readyState === 1) ws.send(msg);
  }
}

const broadcasts: { gameId: string; type: string }[] = [];

export function recentBroadcasts() {
  return broadcasts;
}

export function broadcast(gameId: string, type: string, payload: Record<string, unknown> = {}) {
  broadcasts.push({ gameId, type });
  if (broadcasts.length > 80) broadcasts.shift();
  send(gameId, { type, ...payload });
}

function queueDiff(gameId: string, diff: Diff) {
  mapOf(pending, gameId, () => [] as Diff[]).push(diff);
  metaOf(gameId).revision++;
  if (!timers.has(gameId)) {
    const timer = setTimeout(() => flush(gameId), 100);
    timer.unref();
    timers.set(gameId, timer);
  }
}

function flush(gameId: string) {
  timers.delete(gameId);
  const diffs = pending.get(gameId) ?? [];
  pending.set(gameId, []);
  const snap = lobbySnapshot(gameId);
  send(gameId, {
    type: "lobby",
    revision: snap.revision,
    counts: { total: snap.total, ready: snap.readyCount },
    locked: snap.locked,
    cap: snap.cap,
    race: snap.race,
    run: snap.run,
    diffs,
  });
}

export function joinLobby(gameId: string, discordId: string, opts: { spectator?: boolean } = {}) {
  if (!getModule(gameId) || !getPlayUser(discordId)) return null;
  const prev = lobbyOf(gameId).get(discordId) ?? { ready: false, connected: false, lastSeen: 0, spectator: false };
  const members = fieldMembers(gameId);
  const already = members.some((member) => member.id === discordId);
  const cap = metaOf(gameId).cap;
  const spectator = !!opts.spectator || kickedOf(gameId).has(discordId) || droppedNow(gameId, discordId) || (cap > 0 && !already && members.length >= cap);
  const presence: Presence = { ready: spectator ? false : prev.ready, connected: true, lastSeen: Date.now(), spectator };
  lobbyOf(gameId).set(discordId, presence);
  const member = memberForAccount(gameId, discordId);
  if (member) queueDiff(gameId, { op: "upsert", member });
  return presence;
}

export function setReady(gameId: string, discordId: string, ready: boolean) {
  const meta = metaOf(gameId);
  if (meta.locked) return { error: "locked", status: 423 as const };
  joinLobby(gameId, discordId);
  const presence = lobbyOf(gameId).get(discordId);
  if (!presence) return { error: "auth", status: 401 as const };
  if (presence.spectator) return { error: "spectator", status: 403 as const };
  presence.ready = ready;
  const member = memberForAccount(gameId, discordId);
  if (member) queueDiff(gameId, { op: "upsert", member });
  return lobbySnapshot(gameId);
}

export function setLocked(gameId: string, locked: boolean) {
  metaOf(gameId).locked = locked;
  queueDiff(gameId, { op: "meta" });
  return lobbySnapshot(gameId);
}

export function setCap(gameId: string, cap: number) {
  const mod = getModule(gameId);
  const max = mod?.manifest.maxPlayers ?? 1000;
  metaOf(gameId).cap = Math.max(0, Math.min(max, cap));
  queueDiff(gameId, { op: "meta" });
  return lobbySnapshot(gameId);
}

/** Security deny: kept out until a staff member approves that flag. Not a Discord ban. */
export function removeFromLobby(gameId: string, discordId: string): boolean {
  const known = Boolean(getPlayUser(discordId) || botsOf(gameId).has(discordId));
  if (!known) return false;
  kickedOf(gameId).add(discordId);
  lobbyOf(gameId).delete(discordId);
  botsOf(gameId).delete(discordId);
  queueDiff(gameId, { op: "remove", id: discordId });
  return true;
}

/** Soft remove for this lobby or event only. The next event lets them sit again. */
export function dropForThisEvent(gameId: string, discordId: string): boolean {
  const known = Boolean(getPlayUser(discordId) || botsOf(gameId).has(discordId));
  if (!known) return false;
  const map = droppedAt.get(gameId) ?? new Map<string, number>();
  map.set(discordId, generationOf(gameId));
  droppedAt.set(gameId, map);
  lobbyOf(gameId).delete(discordId);
  botsOf(gameId).delete(discordId);
  queueDiff(gameId, { op: "remove", id: discordId });
  return true;
}

export function clearKicked(gameId: string, discordId: string) {
  kickedOf(gameId).delete(discordId);
}

export function leaveAll(discordId: string) {
  for (const gameId of lobbies.keys()) {
    if (!lobbyOf(gameId).has(discordId)) continue;
    lobbyOf(gameId).delete(discordId);
    queueDiff(gameId, { op: "remove", id: discordId });
  }
}

export function raceRoster(gameId: string): RunPlayer[] {
  const used = new Set<string>();
  return fieldMembers(gameId).map((member) => {
    const base = member.displayName || member.username || "Duck";
    let raceName = base;
    let n = 2;
    while (used.has(raceName.toLowerCase())) raceName = `${base} ${n++}`.slice(0, 24);
    used.add(raceName.toLowerCase());
    return {
      id: member.id,
      username: member.username,
      displayName: member.displayName,
      raceName,
      cosmetics: { colorId: member.colorId, accessoryId: member.accessoryId },
      ready: member.ready,
      role: member.role,
      bot: member.bot,
    };
  });
}

export function currentRun(gameId: string): RunRecord | null {
  return runs.get(gameId) ?? null;
}

/** Drops a live run from memory after it is cancelled. The database row stays. */
export function dropLiveRun(gameId: string, runId: string) {
  if (runs.get(gameId)?.id === runId) {
    runs.set(gameId, null);
    bumpEvent(gameId);
  }
  runsById.delete(runId);
}

export function findRun(gameId: string, id: string): RunRecord | null {
  const live = runs.get(gameId);
  if (live?.id === id) return live;
  const stored = runsById.get(id);
  return stored ?? null;
}

export function startRoster(
  gameId: string,
  actor: AuditActor,
  players: RunPlayer[],
  opts: { casual?: boolean; roomCode?: string | null; settings?: import("./types.ts").SettingValues; announce?: boolean } = {},
): RunRecord | { error: string; status: number } {
  const mod = getModule(gameId);
  if (!mod) return { error: "unknown_game", status: 404 };
  if (players.length < mod.manifest.minPlayers) return { error: "need_two", status: 400 };
  const settings = opts.settings ?? getGameSettings(gameId, mod.manifest.settings);
  const base = { gameId, players, settings, actorId: actor.id };
  if (!opts.casual) {
    const pre = mod.onLobbyStart?.(base);
    if (pre && isRunError(pre)) return pre;
  }
  const seed = mod.seed(base) >>> 0;
  const created = mod.createRun({ ...base, seed, casual: Boolean(opts.casual), roomCode: opts.roomCode ?? null });
  if (isRunError(created)) return created;
  runsById.set(created.id, created);
  if (!opts.casual) runs.set(gameId, created);
  insertPlayEvent(
    gameId,
    created,
    { names: created.names, seed: created.seed, players: created.players, looks: created.looks ?? null, settings, roomCode: opts.roomCode ?? null },
    { casual: opts.casual, roomCode: opts.roomCode },
  );
  const dealt = mod.manifest.concealSeed ? `${players.length} players` : `${players.length} players seed=${created.seed}`;
  writeAudit(actor, opts.casual ? "start_casual" : "start_race", dealt, gameId, !opts.casual);
  if (opts.announce !== false && !opts.casual) {
    broadcast(gameId, "race", { race: { id: created.id } });
    broadcast(gameId, "run", { run: { id: created.id } });
  }
  if (!opts.casual) bumpEvent(gameId);
  return created;
}

export function startRun(gameId: string, actor: AuditActor): RunRecord | { error: string; status: number } {
  return startRoster(gameId, actor, raceRoster(gameId));
}

export function controlRun(gameId: string, action: string, actor: AuditActor) {
  if (action === "start") {
    const run = startRun(gameId, actor);
    return run;
  }
  const run = runs.get(gameId);
  if (!run) return { error: "no_race", status: 404 };
  if (action === "pause") {
    run.paused = true;
    broadcast(gameId, "race_control", { action: "pause" });
  } else if (action === "resume") {
    run.paused = false;
    broadcast(gameId, "race_control", { action: "resume" });
  } else if (action === "stop") {
    broadcast(gameId, "race_control", { action: "stop" });
    cancelPlayEvent(run.id);
    runs.set(gameId, null);
    bumpEvent(gameId);
    writeAudit(actor, "race_stop", run.id, gameId, true);
    return { ok: true, race: null, run: null };
  } else if (action === "restart") {
    broadcast(gameId, "race_control", { action: "restart", race: { id: run.id } });
  } else return { error: "bad_action", status: 400 };
  writeAudit(actor, `race_${action}`, run.id, gameId, true);
  return { ok: true, race: { id: run.id, paused: run.paused }, run: { id: run.id, paused: run.paused } };
}

export function recordResults(gameId: string, runId: string, champion: string, results: unknown[], actor: AuditActor) {
  const row = eventRow(gameId, runId);
  if (!row) return { error: "no_race" as const, status: 404 as const };
  if (row.status !== "running") return { error: "immutable" as const, status: 409 as const };
  const run = findRun(gameId, runId);
  if (!run) return { error: "no_race" as const, status: 404 as const };
  const verdict = getModule(gameId)?.confirmResults?.(runId, champion);
  if (verdict && isRunError(verdict)) return { error: verdict.error, status: verdict.status as 400 };
  const winner = run.players.find((player) => player.name === champion);
  if (!winner) return { error: "not_on_roster" as const, status: 400 as const };
  const wrote = finishPlayEvent(runId, champion, winner.id, results.slice(0, 1000));
  if (!wrote) return { error: "immutable" as const, status: 409 as const };
  writeAudit(actor, "record_results", `${champion} (${winner.id})`, gameId, true);
  bumpEvent(gameId);
  return { ok: true as const, championId: winner.id };
}

export function randomizeUnready(gameId: string) {
  const mod = getModule(gameId);
  if (!mod?.randomizeCosmetics) return lobbySnapshot(gameId);
  let index = 0;
  for (const member of fieldMembers(gameId)) {
    if (member.ready) continue;
    const next = mod.randomizeCosmetics({ colorId: member.colorId, accessoryId: member.accessoryId }, index++);
    if (member.bot) {
      const bot = botsOf(gameId).get(member.id);
      if (bot) bot.cosmetics = { ...bot.cosmetics, ...next };
    } else saveCosmetics(member.id, gameId, { ...getCosmetics(member.id, gameId), ...next });
  }
  queueDiff(gameId, { op: "meta" });
  return lobbySnapshot(gameId);
}

export function seedBots(gameId: string, body: unknown) {
  const mod = getModule(gameId);
  if (!mod) return null;
  const obj = Array.isArray(body) ? { bots: body as unknown[] } : ((body ?? {}) as Record<string, unknown>);
  const count = Math.min(500, Math.max(0, Number(obj.count) || 0));
  const readyRate = obj.readyRate == null ? 0.7 : Number(obj.readyRate);
  const list = (Array.isArray(body) ? body : Array.isArray(obj.bots) ? obj.bots : []) as Record<string, unknown>[];
  const table = botsOf(gameId);
  if (count) table.clear();
  const n = count || list.length;
  for (let i = 0; i < n; i++) {
    const raw = list[i] ?? {};
    const rolled = mod.randomizeCosmetics?.({}, i) ?? {};
    const cosmetics = mod.sanitizeCosmetics ? mod.sanitizeCosmetics({ ...rolled, ...raw }, rolled) : { ...rolled };
    const id = String(raw.id || `9${String(1000 + i)}`);
    table.set(id, {
      id,
      username: String(raw.username || `player${i + 1}`),
      displayName: sanitizeName(raw.displayName || raw.globalName || `Player ${i + 1}`, `Player ${i + 1}`),
      cosmetics,
      ready: raw.ready != null ? Boolean(raw.ready) : Math.random() < readyRate,
      bot: true,
    });
  }
  queueDiff(gameId, { op: "meta" });
  const snap = lobbySnapshot(gameId);
  return { total: snap.total, readyCount: snap.readyCount, members: snap.members.slice(0, 8) };
}

export function editLook(gameId: string, discordId: string, cosmetics: Record<string, unknown>, displayName?: string) {
  const bot = botsOf(gameId).get(discordId);
  if (bot) {
    bot.cosmetics = { ...bot.cosmetics, ...cosmetics };
    if (displayName !== undefined) bot.displayName = sanitizeName(displayName, bot.displayName);
    queueDiff(gameId, { op: "meta" });
    return fieldMembers(gameId).find((member) => member.id === discordId) ?? null;
  }
  if (!getPlayUser(discordId)) return null;
  if (displayName !== undefined) upsertPlayUser({ id: discordId, displayName });
  saveCosmetics(discordId, gameId, { ...getCosmetics(discordId, gameId), ...cosmetics });
  if (lobbyOf(gameId).has(discordId)) {
    const member = memberForAccount(gameId, discordId);
    if (member) queueDiff(gameId, { op: "upsert", member });
  }
  return memberForAccount(gameId, discordId);
}

export function clearBots(gameId: string) {
  botsOf(gameId).clear();
  queueDiff(gameId, { op: "meta" });
  return lobbySnapshot(gameId);
}

export function addSocket(gameId: string, discordId: string, ws: WebSocket) {
  const set = socketsOf(gameId).get(discordId) ?? new Set<WebSocket>();
  set.add(ws);
  socketsOf(gameId).set(discordId, set);
}

export function removeSocket(gameId: string, discordId: string, ws: WebSocket) {
  const set = socketsOf(gameId).get(discordId);
  if (!set) return;
  set.delete(ws);
  if (set.size) return;
  socketsOf(gameId).delete(discordId);
  const presence = lobbyOf(gameId).get(discordId);
  if (!presence) return;
  presence.connected = false;
  presence.lastSeen = Date.now();
  const member = memberForAccount(gameId, discordId);
  if (member) queueDiff(gameId, { op: "upsert", member });
}

export function socketHello(gameId: string): string {
  const snap = lobbySnapshot(gameId);
  return JSON.stringify({
    type: "lobby",
    revision: snap.revision,
    counts: { total: snap.total, ready: snap.readyCount },
    locked: snap.locked,
    cap: snap.cap,
    race: snap.race,
    run: snap.run,
    diffs: [],
  });
}

export function resetLobby() {
  for (const timer of timers.values()) clearTimeout(timer);
  lobbies.clear();
  metas.clear();
  runs.clear();
  runsById.clear();
  kicked.clear();
  eventGeneration.clear();
  droppedAt.clear();
  bots.clear();
  sockets.clear();
  pending.clear();
  timers.clear();
  broadcasts.length = 0;
}
