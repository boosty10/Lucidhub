import { readFileSync } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.ts";
import {
  archive,
  backupFile,
  createBackup,
  canAccessChat,
  createRoom,
  currentChampion,
  deleteChat,
  describeRoom,
  gameStats,
  getStoredRun,
  hubSnapshot,
  joinRoom,
  listBackups,
  listChat,
  muteChat,
  postChat,
  publicStanding,
  standings,
  startRoom,
} from "./features.ts";
import { onSessionEnd, sessionFromRequest, unblockAccount, type SessionWithHash } from "../auth.ts";
import {
  clearBots,
  clearKicked,
  controlRun,
  editLook,
  dropForThisEvent,
  fieldMembers,
  findRun,
  joinLobby,
  leaveAll,
  lobbySnapshot,
  randomizeUnready,
  recordResults,
  removeFromLobby,
  seedBots,
  setCap,
  setLocked,
  setReady,
  startRun,
} from "./lobby.ts";
import { hubHome, setHubNotify } from "./hub-data.ts";
import { renderHub, type HubView } from "./hub-pages.ts";
import {
  modulePage,
  platformHtml,
  renderDenied,
  renderGenericHome,
  renderGenericLobby,
  renderGenericRun,
  renderLogin,
  sendHtml,
} from "./pages.ts";
import { capsFor, can, isAdmin, isHubAdmin, isStaff, ownerId, roleOf, staffRoster, type StaffAction } from "./roles.ts";
import { getModule, listModules, loadModules, mounts, publicPath } from "./registry.ts";
import { approveDevice, approveSharedIp, blockedList, issueCsrf, tokensMatch } from "./security.ts";
import {
  avatarUrl,
  countCosmetics,
  getCosmetics,
  getFlag,
  getGameSettings,
  getPlayUser,
  listAllowlist,
  listAudit,
  listFlags,
  listHistory,
  pendingFlagCount,
  platformSecuritySettings,
  removeAllowlistPrefix,
  saveGameSettings,
  savePlatformSecurity,
  setStoredStaff,
  updateFlag,
  upsertPlayUser,
  writeAudit,
  type AuditActor,
  type PlayUser,
} from "./store.ts";
import type { GameModule, PublicMember } from "./types.ts";

let logoutHooked = false;

function actor(user: PlayUser): AuditActor {
  return { id: user.discordId, name: user.displayName, role: roleOf(user.discordId) };
}

function requirePlayer(req: FastifyRequest, reply: FastifyReply): { row: SessionWithHash; user: PlayUser } | null {
  const row = sessionFromRequest(req);
  if (!row) {
    reply.code(401).send({ error: "auth" });
    return null;
  }
  const user = getPlayUser(row.discordId) ?? upsertPlayUser({ id: row.discordId, username: row.username, avatar: row.avatar, globalName: row.username });
  return { row, user };
}

function requireCap(userId: string, action: StaffAction, reply: FastifyReply) {
  if (can(userId, action)) return true;
  reply.code(403).send({ error: "forbidden", role: roleOf(userId) });
  return false;
}

function gameOr404(gameId: string, reply: FastifyReply): GameModule | null {
  const game = getModule(gameId);
  if (!game) reply.code(404).send({ error: "unknown_game" });
  return game ?? null;
}

function mePayload(gameId: string | null, user: PlayUser, row: SessionWithHash) {
  const cosmetics = gameId ? getCosmetics(user.discordId, gameId) : {};
  const presence = gameId ? fieldMembers(gameId).find((member) => member.id === user.discordId) : undefined;
  return {
    id: user.discordId,
    username: user.username,
    globalName: user.globalName,
    displayName: user.displayName,
    avatar: avatarUrl(user.discordId, user.avatar),
    colorId: typeof cosmetics.colorId === "string" ? cosmetics.colorId : "sunshine",
    accessoryId: typeof cosmetics.accessoryId === "string" ? cosmetics.accessoryId : "none",
    ready: presence?.ready ?? false,
    connected: presence?.connected ?? false,
    role: roleOf(user.discordId),
    isAdmin: isAdmin(user.discordId),
    isStaff: isStaff(user.discordId),
    isHubAdmin: isHubAdmin(user.discordId),
    blocked: blockedList(row),
    csrf: row.csrf,
    games: profileGames(user.discordId),
  };
}

function profileGames(discordId: string) {
  return listModules()
    .filter((loaded) => !loaded.game.manifest.skeleton)
    .map((loaded) => {
      const cosmetics = getCosmetics(discordId, loaded.game.manifest.id);
      const bits = [cosmetics.colorId, cosmetics.accessoryId].filter((part) => typeof part === "string" && part !== "none");
      return {
        id: loaded.game.manifest.id,
        name: loaded.game.manifest.name,
        icon: loaded.game.manifest.icon,
        path: publicPath(loaded.game),
        summary: bits.length ? bits.join(" · ") : "",
      };
    });
}

function publicGame(game: GameModule) {
  const mountsFor = mounts(game);
  return {
    id: game.manifest.id,
    name: game.manifest.name,
    icon: game.manifest.icon,
    description: game.manifest.description,
    path: publicPath(game),
    aliases: mountsFor.filter((path) => path !== publicPath(game)),
    minPlayers: game.manifest.minPlayers,
    maxPlayers: game.manifest.maxPlayers,
    playMode: game.manifest.playMode ?? "online",
    homeLabel: game.manifest.homeLabel ?? "Play",
    skeleton: Boolean(game.manifest.skeleton),
    cosmetics: Boolean(game.manifest.features?.cosmetics),
    clientEntry: game.clientEntry ?? null,
  };
}

function paging(query: Record<string, unknown>, fallback = 40) {
  return {
    offset: Math.max(0, Number(query.offset) || 0),
    limit: Math.min(100, Math.max(1, Number(query.limit) || fallback)),
    q: String(query.q ?? ""),
    filter: String(query.filter ?? "all"),
    status: String(query.status ?? ""),
  };
}

function filterMembers(members: PublicMember[], q: string, filter: string) {
  let rows = members;
  if (q) {
    const needle = q.toLowerCase();
    rows = rows.filter((member) => member.displayName.toLowerCase().includes(needle) || member.username.toLowerCase().includes(needle) || member.id.includes(needle));
  }
  if (filter === "ready") rows = rows.filter((member) => member.ready);
  if (filter === "unready") rows = rows.filter((member) => !member.ready);
  return rows;
}

function presentRun(run: { players: { id: string; name: string }[]; startedAt?: number }, user: PlayUser, extra: Record<string, unknown> = {}) {
  const mine = run.players.find((player) => player.id === user.discordId);
  return { ...run, ...extra, serverNow: Date.now(), viewer: mine?.name ?? user.displayName, follow: mine ? mine.name : true };
}

function stripSeed(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSeed);
  if (!value || typeof value !== "object") return value;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === "seed") continue;
    copy[key] = stripSeed(item);
  }
  return copy;
}

export async function registerPlayRoutes(app: FastifyInstance) {
  await loadModules();
  app.addHook("preSerialization", async (req, _reply, payload) => {
    if (!payload || typeof payload !== "object") return payload;
    const gameId = (req.url.split("?")[0] ?? "").match(/^\/api\/play\/([^/]+)/)?.[1];
    if (!gameId || !getModule(gameId)?.manifest.concealSeed) return payload;
    return stripSeed(payload);
  });
  if (!logoutHooked) {
    logoutHooked = true;
    onSessionEnd((discordId) => leaveAll(discordId));
  }

  app.addHook("preHandler", async (req, reply) => {
    const path = req.url.split("?")[0] ?? "";
    if (!path.startsWith("/api/play")) return;
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
    const row = sessionFromRequest(req);
    const header = req.headers["x-csrf-token"];
    const token = Array.isArray(header) ? header[0] : header;
    if (!row?.csrf || !token || !tokensMatch(row.csrf, token)) {
      reply.code(403).send({ error: "csrf" });
      return reply;
    }
  });

  app.get("/api/play/config", async () => ({
    dev: config.devFakeLogin,
    discordConfigured: Boolean(config.discord.clientId && config.discord.clientSecret),
    games: listModules().map((loaded) => publicGame(loaded.game)),
  }));

  app.get("/api/play/games", async () => ({
    games: listModules()
      .filter((loaded) => !loaded.game.manifest.skeleton)
      .map((loaded) => publicGame(loaded.game)),
  }));

  app.get("/api/play/csrf", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player) return;
    return { csrf: issueCsrf(player.row) };
  });

  app.get("/api/play/me", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player) return;
    issueCsrf(player.row);
    return mePayload(null, player.user, player.row);
  });

  app.post<{ Body: { displayName?: string } }>("/api/play/me", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player) return;
    if (req.body?.displayName !== undefined) upsertPlayUser({ id: player.user.discordId, displayName: String(req.body.displayName) });
    const user = getPlayUser(player.user.discordId)!;
    return mePayload(null, user, player.row);
  });

  app.get<{ Querystring: { q?: string; offset?: string; limit?: string } }>("/api/play/hub", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player) return;
    return hubHome(player.user, { q: req.query.q, offset: Number(req.query.offset) || 0, limit: Number(req.query.limit) || 40 });
  });

  app.post<{ Body: { on?: boolean } }>("/api/play/notify", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player) return;
    return { on: setHubNotify(player.user.discordId, Boolean(req.body?.on)) };
  });

  app.get("/api/play/admin/overview", async (req, reply) => {
    const game = String((req.query as { game?: string }).game || "duck-race");
    return overview(req, reply, game);
  });

  app.get("/api/play/admin/staff", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "audit", reply)) return;
    return {
      role: roleOf(player.user.discordId),
      staff: staffRoster().map((row) => {
        const user = getPlayUser(row.id);
        return { id: row.id, role: row.role, source: row.source, name: user?.displayName || row.id };
      }),
    };
  });

  app.post<{ Body: { id?: string; role?: string } }>("/api/play/admin/staff", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "staff", reply)) return;
    const id = String(req.body?.id || "").trim();
    const role = String(req.body?.role || "");
    if (!id || id === ownerId()) return reply.code(400).send({ error: "bad_id" });
    if (role !== "admin" && role !== "mod" && role !== "player") return reply.code(400).send({ error: "bad_role" });
    setStoredStaff(id, role, player.user.discordId);
    writeAudit(actor(player.user), "set_staff", `${id}=${role}`, null, true);
    return { ok: true, role: roleOf(id) };
  });

  app.get("/api/play/admin/audit", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "audit", reply)) return;
    const page = paging(req.query as Record<string, unknown>, 40);
    return listAudit(page);
  });

  app.get("/api/play/admin/security", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "security", reply)) return;
    const page = paging(req.query as Record<string, unknown>, 40);
    const flags = listFlags({ status: page.status || "pending", q: page.q, offset: page.offset, limit: page.limit });
    return {
      ...flags,
      allowlist: listAllowlist().map((row) => ({
        prefix: row.ip_hash.slice(0, 12),
        ipHash: `${row.ip_hash.slice(0, 12)}…`,
        note: row.note,
        at: row.at,
        by: row.by_name,
      })),
      settings: platformSecuritySettings(),
    };
  });

  app.post<{ Body: { id?: string; note?: string } }>("/api/play/admin/security/approve", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "security", reply)) return;
    const flag = getFlag(String(req.body?.id || ""));
    if (!flag) return reply.code(404).send({ error: "not_found" });
    updateFlag(flag.id, "approved", req.body?.note || "household");
    if (flag.ipHash) approveSharedIp(flag.ipHash, req.body?.note || "household", player.user.displayName);
    if (flag.deviceId) approveDevice(flag.deviceId, flag.accountId);
    unblockAccount(flag.accountId);
    for (const loaded of listModules()) {
      clearKicked(loaded.game.manifest.id, flag.accountId);
      joinLobby(loaded.game.manifest.id, flag.accountId);
    }
    writeAudit(actor(player.user), "approve_flag", flag.id, flag.gameId, true);
    return { ok: true };
  });

  app.post<{ Body: { id?: string } }>("/api/play/admin/security/deny", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "security", reply)) return;
    const flag = getFlag(String(req.body?.id || ""));
    if (!flag) return reply.code(404).send({ error: "not_found" });
    updateFlag(flag.id, "denied");
    for (const loaded of listModules()) removeFromLobby(loaded.game.manifest.id, flag.accountId);
    writeAudit(actor(player.user), "deny_flag", flag.id, flag.gameId, true);
    return { ok: true };
  });

  app.post<{ Body: { remove?: string } }>("/api/play/admin/security/allowlist", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "security", reply)) return;
    if (req.body?.remove) removeAllowlistPrefix(String(req.body.remove));
    writeAudit(actor(player.user), "edit_allowlist", undefined, null, true);
    return { ok: true };
  });

  app.post<{ Body: { accountMinAgeDays?: number; requireVerifiedEmail?: boolean; minGuildDays?: number } }>("/api/play/admin/security/settings", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "settings", reply)) return;
    savePlatformSecurity({
      accountMinAgeDays: req.body?.accountMinAgeDays,
      requireVerifiedEmail: req.body?.requireVerifiedEmail,
      minGuildDays: req.body?.minGuildDays,
    });
    writeAudit(actor(player.user), "security_settings", undefined, null, true);
    return platformSecuritySettings();
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/me", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    issueCsrf(player.row);
    return mePayload(game.manifest.id, getPlayUser(player.user.discordId)!, player.row);
  });

  app.post<{ Params: { game: string }; Body: { displayName?: string; colorId?: string; accessoryId?: string } }>("/api/play/:game/me", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const prev = getCosmetics(player.user.discordId, game.manifest.id);
    const next = game.sanitizeCosmetics ? game.sanitizeCosmetics(req.body ?? {}, prev) : prev;
    editLook(game.manifest.id, player.user.discordId, next, req.body?.displayName);
    const user = getPlayUser(player.user.discordId)!;
    return mePayload(game.manifest.id, user, player.row);
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/lobby", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const snap = lobbySnapshot(game.manifest.id);
    const page = paging(req.query as Record<string, unknown>, 40);
    const rows = filterMembers(snap.members, page.q, page.filter);
    const you = snap.members.find((member) => member.id === player.user.discordId) ?? mePayload(game.manifest.id, player.user, player.row);
    return { ...snap, members: rows.slice(page.offset, page.offset + page.limit), matched: rows.length, offset: page.offset, limit: page.limit, you };
  });

  app.post<{ Params: { game: string }; Body: { ready?: boolean } }>("/api/play/:game/lobby/ready", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const blocked = blockedList(player.row);
    if (blocked?.length) return reply.code(403).send({ error: "blocked", reasons: blocked });
    const result = setReady(game.manifest.id, player.user.discordId, Boolean(req.body?.ready));
    if ("error" in result) return reply.code(result.status ?? 400).send(result);
    return result;
  });

  app.post<{ Params: { game: string } }>("/api/play/:game/lobby/start", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "start", reply)) return;
    const run = startRun(game.manifest.id, actor(player.user));
    if ("error" in run) return reply.code(run.status).send(run);
    return run;
  });

  app.post<{ Params: { game: string }; Body: { locked?: boolean } }>("/api/play/:game/lobby/lock", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "lock", reply)) return;
    const snap = setLocked(game.manifest.id, Boolean(req.body?.locked));
    writeAudit(actor(player.user), snap.locked ? "lock_lobby" : "unlock_lobby", undefined, game.manifest.id, true);
    return snap;
  });

  app.post<{ Params: { game: string }; Body: { cap?: number } }>("/api/play/:game/lobby/cap", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "cap", reply)) return;
    const snap = setCap(game.manifest.id, Number(req.body?.cap) || 0);
    writeAudit(actor(player.user), "set_cap", String(snap.cap), game.manifest.id, true);
    return snap;
  });

  app.post<{ Params: { game: string } }>("/api/play/:game/lobby/randomize", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "randomize", reply)) return;
    const snap = randomizeUnready(game.manifest.id);
    writeAudit(actor(player.user), "randomize_unready", undefined, game.manifest.id, true);
    return snap;
  });

  app.post<{ Params: { game: string }; Body: { id?: string } }>("/api/play/:game/lobby/kick", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "kick", reply)) return;
    const id = String(req.body?.id || "");
    if (roleOf(id) === "owner") return reply.code(403).send({ error: "cannot_remove_owner" });
    // Lobby removal only. This never bans or kicks the Discord account.
    if (!dropForThisEvent(game.manifest.id, id)) return reply.code(404).send({ error: "not_found" });
    writeAudit(actor(player.user), "soft_kick", id, game.manifest.id, true);
    return lobbySnapshot(game.manifest.id);
  });

  app.get<{ Params: { game: string; id: string } }>("/api/play/:game/run/:id", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const live = findRun(game.manifest.id, req.params.id);
    if (live) return presentRun(live, player.user);
    const stored = getStoredRun(game.manifest.id, req.params.id);
    if (!stored) return reply.code(404).send({ error: "no_race" });
    return presentRun(stored, player.user, { replay: true });
  });

  app.get<{ Params: { game: string; id: string } }>("/api/play/:game/match/:id", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    if (!game.matchView) return reply.code(404).send({ error: "no_match" });
    const view = game.matchView(req.params.id, player.user.discordId);
    if (!view) return reply.code(404).send({ error: "no_match" });
    return view;
  });

  app.post<{ Params: { game: string; id: string }; Body: Record<string, unknown> }>("/api/play/:game/match/:id", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    if (!game.matchAction) return reply.code(404).send({ error: "no_match" });
    const result = game.matchAction(req.params.id, player.user.discordId, req.body ?? {});
    if (!result) return reply.code(404).send({ error: "no_match" });
    if ("error" in result && typeof result.status === "number" && !("phase" in result)) return reply.code(result.status).send(result);
    return result;
  });

  app.post<{ Params: { game: string; id: string }; Body: { champion?: string; results?: unknown[] } }>("/api/play/:game/run/:id/results", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const champion = String(req.body?.champion || "");
    const results = Array.isArray(req.body?.results) ? req.body.results : [];
    const live = findRun(game.manifest.id, req.params.id);
    const stored = live ?? getStoredRun(game.manifest.id, req.params.id);
    if (!stored) return reply.code(404).send({ error: "no_race" });
    const roster = stored.players ?? [];
    const onRoster = roster.some((entry) => entry.id === player.user.discordId);
    if (!onRoster && !isStaff(player.user.discordId)) return reply.code(403).send({ error: "forbidden" });
    const recorded = recordResults(game.manifest.id, req.params.id, champion, results, actor(player.user));
    if ("error" in recorded) return reply.code(recorded.status ?? 400).send(recorded);
    return recorded;
  });

  app.post<{ Params: { game: string }; Body: { action?: string } }>("/api/play/:game/admin/run", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const action = String(req.body?.action || "");
    const perm = (action === "resume" ? "pause" : action) as StaffAction;
    if (!can(player.user.discordId, perm)) return reply.code(403).send({ error: "forbidden", role: roleOf(player.user.discordId) });
    const result = controlRun(game.manifest.id, action, actor(player.user));
    if ("error" in result) return reply.code(result.status ?? 400).send(result);
    return result;
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/admin/overview", async (req, reply) => overview(req, reply, req.params.game));

  app.post<{ Params: { game: string }; Body: Record<string, unknown> }>("/api/play/:game/admin/settings", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "settings", reply)) return;
    const settings = saveGameSettings(game.manifest.id, game.manifest.settings, req.body ?? {});
    writeAudit(actor(player.user), "update_settings", undefined, game.manifest.id, true);
    return settings;
  });

  app.post<{ Params: { game: string }; Body: { id?: string; reset?: boolean; colorId?: string; accessoryId?: string; displayName?: string } }>("/api/play/:game/admin/look", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "look", reply)) return;
    const id = String(req.body?.id || "");
    const prev = getCosmetics(id, game.manifest.id);
    const next = req.body?.reset ? (game.sanitizeCosmetics?.({}, {}) ?? {}) : game.sanitizeCosmetics ? game.sanitizeCosmetics(req.body ?? {}, prev) : prev;
    const member = editLook(game.manifest.id, id, next, req.body?.reset ? undefined : req.body?.displayName);
    if (!member) return reply.code(404).send({ error: "not_found" });
    writeAudit(actor(player.user), "edit_look", id, game.manifest.id, true);
    return member;
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/admin/players", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "kick", reply)) return;
    const page = paging(req.query as Record<string, unknown>, 40);
    const rows = filterMembers(fieldMembers(game.manifest.id), page.q, "all");
    return { total: rows.length, offset: page.offset, limit: page.limit, members: rows.slice(page.offset, page.offset + page.limit) };
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/admin/history", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "history", reply)) return;
    return { history: listHistory(game.manifest.id, 50) };
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/admin/history.csv", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "history", reply)) return;
    const lines = ["id,title,seed,startedAt,finishedAt,champion,entrants"];
    for (const row of listHistory(game.manifest.id, 100)) {
      const seed = game.manifest.concealSeed ? "" : (row.seed ?? "");
      lines.push([row.id, JSON.stringify(row.title ?? ""), seed, row.startedAt, row.finishedAt ?? "", JSON.stringify(row.champion ?? ""), row.names.length].join(","));
    }
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${game.manifest.id}-history.csv"`);
    return lines.join("\n");
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/hub", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const hub = hubSnapshot(game.manifest.id);
    return { ...hub, leaders: hub.leaders.map(publicStanding) };
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/leaderboard", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const rows = standings(game.manifest.id).map(publicStanding);
    return { players: rows.length, leaders: rows };
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/champions", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const leaders = standings(game.manifest.id).filter((row) => row.wins > 0).map(publicStanding);
    return { champion: currentChampion(game.manifest.id), champions: leaders, stats: gameStats(game.manifest.id), archive: archive(game.manifest.id, 24) };
  });

  app.get<{ Params: { game: string }; Querystring: { room?: string } }>("/api/play/:game/chat", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const room = req.query.room || "main";
    if (!canAccessChat(game.manifest.id, room, player.user.discordId)) return reply.code(403).send({ error: "not_member" });
    return { messages: listChat(game.manifest.id, room) };
  });

  app.post<{ Params: { game: string }; Body: { text?: string; room?: string } }>("/api/play/:game/chat", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const result = postChat(game.manifest.id, player.user, String(req.body?.text ?? ""), req.body?.room || "main");
    if ("error" in result) return reply.code(result.status ?? 400).send({ error: result.error });
    return result;
  });

  app.delete<{ Params: { game: string; id: string } }>("/api/play/:game/chat/:id", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "kick", reply)) return;
    if (!deleteChat(game.manifest.id, Number(req.params.id), actor(player.user))) return reply.code(404).send({ error: "not_found" });
    return { ok: true };
  });

  app.post<{ Params: { game: string }; Body: { id?: string; muted?: boolean } }>("/api/play/:game/chat/mute", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "kick", reply)) return;
    const result = muteChat(game.manifest.id, String(req.body?.id || ""), actor(player.user), req.body?.muted !== false);
    if ("error" in result) return reply.code(result.status ?? 400).send(result);
    return result;
  });

  app.post<{ Params: { game: string }; Body: { kind?: string; seats?: number; speed?: string; skill?: string; botCount?: number; fillBots?: boolean } }>("/api/play/:game/rooms", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const blocked = blockedList(player.row);
    if (blocked?.length) return reply.code(403).send({ error: "blocked", reasons: blocked });
    const result = createRoom(game.manifest.id, player.user, req.body ?? {});
    if ("error" in result) return reply.code(result.status ?? 400).send(result);
    return result;
  });

  app.post<{ Params: { game: string }; Body: { code?: string } }>("/api/play/:game/rooms/join", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const blocked = blockedList(player.row);
    if (blocked?.length) return reply.code(403).send({ error: "blocked", reasons: blocked });
    const result = joinRoom(game.manifest.id, player.user, String(req.body?.code || ""));
    if ("error" in result) return reply.code(result.status ?? 400).send(result);
    return result;
  });

  app.get<{ Params: { game: string; code: string } }>("/api/play/:game/rooms/:code", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const room = describeRoom(game.manifest.id, req.params.code, player.user.discordId);
    if (!room) return reply.code(404).send({ error: "not_found" });
    return room;
  });

  app.post<{ Params: { game: string; code: string } }>("/api/play/:game/rooms/:code/start", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    const result = startRoom(game.manifest.id, player.user, req.params.code);
    if ("error" in result) return reply.code(result.status ?? 400).send(result);
    return result;
  });

  app.get<{ Params: { game: string } }>("/api/play/:game/admin/signups", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "audit", reply)) return;
    return {
      live: true,
      ping: getGameSettings(game.manifest.id, [{ key: "signupPing", label: "Ping", type: "boolean", default: true }]).signupPing !== false,
      members: fieldMembers(game.manifest.id).filter((member) => !member.bot),
    };
  });

  app.post<{ Params: { game: string }; Body: { ping?: boolean } }>("/api/play/:game/admin/signups", async (req, reply) => {
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player || !requireCap(player.user.discordId, "settings", reply)) return;
    saveGameSettings(game.manifest.id, [{ key: "signupPing", label: "Ping", type: "boolean", default: true }], { signupPing: req.body?.ping !== false });
    return { ping: req.body?.ping !== false };
  });

  app.get("/api/play/admin/backups", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "audit", reply)) return;
    return { backups: listBackups() };
  });

  app.post("/api/play/admin/backups", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "settings", reply)) return;
    const backup = createBackup(`manual by ${player.user.displayName}`, false);
    writeAudit(actor(player.user), "backup", String(backup.id), null, true);
    return { id: backup.id, at: backup.at, note: backup.note, automatic: backup.automatic, bytes: backup.bytes };
  });

  app.get<{ Params: { id: string } }>("/api/play/admin/backups/:id", async (req, reply) => {
    const player = requirePlayer(req, reply);
    if (!player || !requireCap(player.user.discordId, "settings", reply)) return;
    const file = backupFile(Number(req.params.id));
    if (!file) return reply.code(404).send({ error: "not_found" });
    return reply.type("application/octet-stream").header("Content-Disposition", `attachment; filename="jflohub-${req.params.id}.db"`).send(readFileSync(file));
  });

  app.post<{ Params: { game: string } }>("/api/play/:game/dev/bots", async (req, reply) => {
    if (!config.devFakeLogin) return reply.code(404).send({ error: "dev_disabled" });
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    return seedBots(game.manifest.id, req.body);
  });

  app.delete<{ Params: { game: string } }>("/api/play/:game/dev/bots", async (req, reply) => {
    if (!config.devFakeLogin) return reply.code(404).send({ error: "dev_disabled" });
    const game = gameOr404(req.params.game, reply);
    const player = requirePlayer(req, reply);
    if (!game || !player) return;
    return clearBots(game.manifest.id);
  });

  const hubPages: HubView[] = ["games", "events", "tournaments", "giveaways", "leaderboards", "notifications", "profile", "partners"];
  const sendHub = (page: HubView) => async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { error?: string; q?: string; offset?: string };
    const path = req.url.split("?")[0] || "/play";
    if (!sessionFromRequest(req) || query.error) {
      return sendHtml(reply, renderLogin({ error: query.error, next: path, theme: "jflo", lede: "One Discord login for the lobby, every game, and the events on JFLO Games." }));
    }
    const row = sessionFromRequest(req)!;
    const user = getPlayUser(row.discordId) ?? upsertPlayUser({ id: row.discordId, username: row.username, avatar: row.avatar, globalName: row.username });
    const data = hubHome(user, { q: query.q, offset: Number(query.offset) || 0, limit: 40 });
    return sendHtml(reply, renderHub(page, data, String(query.q ?? "")));
  };
  app.get("/play", sendHub("lobby"));
  for (const page of hubPages) app.get(`/play/${page}`, sendHub(page));

  for (const loaded of listModules()) loaded.game.extraRoutes?.(app);

  for (const loaded of listModules()) {
    for (const prefix of mounts(loaded.game)) {
      const gameId = loaded.game.manifest.id;
      app.get(prefix, async (req, reply) => gatePage(req, reply, prefix, gameId === "duck-race" ? "duck" : "jflo", () => modulePage(gameId, "home") ?? renderGenericHome(loaded.game)));
      app.get(`${prefix}/lobby`, async (req, reply) => {
        if (!sessionFromRequest(req)) return reply.redirect(prefix);
        return sendHtml(reply, modulePage(gameId, "lobby") ?? renderGenericLobby(loaded.game));
      });
      const sendRun = async (req: FastifyRequest, reply: FastifyReply) => {
        if (!sessionFromRequest(req)) return reply.redirect(prefix);
        return sendHtml(reply, modulePage(gameId, "run") ?? renderGenericRun(loaded.game));
      };
      app.get(`${prefix}/race/:id`, sendRun);
      app.get(`${prefix}/run/:id`, sendRun);
      app.get(`${prefix}/leaderboard`, async (req, reply) => {
        if (!sessionFromRequest(req)) return reply.redirect(prefix);
        return sendHtml(reply, platformHtml("leaderboard.html"));
      });
      app.get(`${prefix}/champions`, async (req, reply) => {
        if (!sessionFromRequest(req)) return reply.redirect(prefix);
        return sendHtml(reply, platformHtml("champions.html"));
      });
      app.get(`${prefix}/admin`, async (req, reply) => {
        const row = sessionFromRequest(req);
        if (!row) return reply.redirect(prefix);
        if (!isStaff(row.discordId)) return sendHtml(reply, renderDenied(prefix), 403);
        return sendHtml(reply, platformHtml("admin.html"));
      });
    }
  }
}

function gatePage(req: FastifyRequest, reply: FastifyReply, next: string, theme: "duck" | "jflo", signedIn: () => string) {
  const error = (req.query as { error?: string }).error;
  if (!sessionFromRequest(req) || error) {
    const lede = theme === "duck"
      ? "Sign in with Discord to dress your duck and join the lobby. The same login opens the rest of Jflo Hub."
      : "One Discord login for the dashboard and every game on the hub.";
    return sendHtml(reply, renderLogin({ error, next, theme, lede }));
  }
  return sendHtml(reply, signedIn());
}

async function overview(req: FastifyRequest, reply: FastifyReply, gameId: string) {
  const game = gameOr404(gameId, reply);
  const player = requirePlayer(req, reply);
  if (!game || !player || !requireCap(player.user.discordId, "audit", reply)) return;
  const snap = lobbySnapshot(game.manifest.id);
  return {
    role: roleOf(player.user.discordId),
    caps: capsFor(player.user.discordId),
    lobby: { total: snap.total, ready: snap.readyCount, locked: snap.locked, cap: snap.cap },
    race: snap.race,
    run: snap.run,
    settings: getGameSettings(game.manifest.id, game.manifest.settings),
    schema: game.manifest.settings,
    flagsPending: pendingFlagCount(),
    game: publicGame(game),
  };
}

export function cosmeticRows(discordId: string, gameId: string) {
  return countCosmetics(discordId, gameId);
}
