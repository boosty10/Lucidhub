import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { buildApp } from "../src/server/app.ts";
import type { Bot } from "../src/server/bot.ts";
import { adminIdSet, config, DEFAULT_ADMIN_DISCORD_IDS } from "../src/server/config.ts";
import { db } from "../src/server/db.ts";
import { chatRate, createBackup } from "../src/server/platform/features.ts";
import { recentBroadcasts, resetLobby } from "../src/server/platform/lobby.ts";
import { resetPlatform } from "../src/server/platform/reset.ts";
import { roleOf } from "../src/server/platform/roles.ts";
import { ProcessManager } from "../src/server/processes.ts";

const fakeBot = { ready: () => false, status: async () => ({}), registerCommands: async () => {}, post: async () => {} } as unknown as Bot;

describe("duck race hub features", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];

  beforeEach(async () => {
    resetPlatform();
    ({ app } = await buildApp(fakeBot, new ProcessManager()));
  });
  afterEach(async () => {
    await app.close();
  });

  async function login(id: string, extra = "", next = "/ducks") {
    const res = await app.inject({ method: "GET", url: `/auth/dev?id=${id}&next=${encodeURIComponent(next)}${extra}` });
    const raw = res.headers["set-cookie"];
    const line = (Array.isArray(raw) ? raw : [raw ?? ""]).find((item) => String(item).startsWith("hub_sid=")) ?? "";
    return line.split(";")[0]?.slice("hub_sid=".length) ?? "";
  }

  async function csrf(token: string) {
    const res = await app.inject({ method: "GET", url: "/api/play/csrf", cookies: { hub_sid: token } });
    return (res.json() as { csrf: string }).csrf;
  }

  async function post(token: string, url: string, body: Record<string, unknown> = {}) {
    return app.inject({ method: "POST", url, cookies: { hub_sid: token }, headers: { "x-csrf-token": await csrf(token) }, payload: body });
  }
  async function del(token: string, url: string) {
    return app.inject({ method: "DELETE", url, cookies: { hub_sid: token }, headers: { "x-csrf-token": await csrf(token) } });
  }

  it("chats with badges, then lets staff delete or mute without banning", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const posted = await post(maya, "/api/play/duck-race/chat", { text: "quack 🦆" });
    expect(posted.statusCode).toBe(200);
    const message = (posted.json() as { message: { id: number; badges: string[]; body: string } }).message;
    expect(message.body).toContain("🦆");
    expect(message.badges).toContain("new");
    const listed = await app.inject({ method: "GET", url: "/api/play/duck-race/chat", cookies: { hub_sid: host } });
    expect((listed.json() as { messages: { id: number }[] }).messages.some((row) => row.id === message.id)).toBe(true);

    const denied = await del(maya, `/api/play/duck-race/chat/${message.id}`);
    expect(denied.statusCode).toBe(403);
    const removed = await del(host, `/api/play/duck-race/chat/${message.id}`);
    expect(removed.statusCode).toBe(200);
    const after = await app.inject({ method: "GET", url: "/api/play/duck-race/chat", cookies: { hub_sid: host } });
    expect((after.json() as { messages: { id: number }[] }).messages.some((row) => row.id === message.id)).toBe(false);

    const mute = await post(host, "/api/play/duck-race/chat/mute", { id: "1002" });
    expect(mute.statusCode).toBe(200);
    const blocked = await post(maya, "/api/play/duck-race/chat", { text: "still here" });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ error: "muted" });
    const still = await app.inject({ method: "GET", url: "/api/play/me", cookies: { hub_sid: maya } });
    expect(still.statusCode).toBe(200);
    const unmute = await post(host, "/api/play/duck-race/chat/mute", { id: "1002", muted: false });
    expect(unmute.statusCode).toBe(200);
    expect((await post(maya, "/api/play/duck-race/chat", { text: "back" })).statusCode).toBe(200);

    chatRate.max = 2;
    const talker = await login("1003");
    expect((await post(talker, "/api/play/duck-race/chat", { text: "one" })).statusCode).toBe(200);
    expect((await post(talker, "/api/play/duck-race/chat", { text: "two" })).statusCode).toBe(200);
    expect((await post(talker, "/api/play/duck-race/chat", { text: "three" })).statusCode).toBe(429);
  });

  it("opens a private room code and keeps casual races off the board", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const practice = await post(host, "/api/play/duck-race/rooms", { kind: "practice", botCount: 3, skill: "hard" });
    expect(practice.statusCode).toBe(200);
    const practiceBody = practice.json() as { race: { id: string; casual: boolean; code: string } };
    expect(practiceBody.race.casual).toBe(true);
    expect(practiceBody.race.code).toMatch(/^DUCK-[A-Z0-9]{4}$/);

    const room = await post(host, "/api/play/duck-race/rooms", { kind: "private", seats: 4, speed: "fast", fillBots: false });
    const code = (room.json() as { room: { code: string } }).room.code;
    expect(code).toMatch(/^DUCK-[A-Z0-9]{4}$/);
    const joined = await post(maya, "/api/play/duck-race/rooms/join", { code });
    expect(joined.statusCode).toBe(200);
    const before = recentBroadcasts().filter((item) => item.type === "chat").length;
    const outsider = await login("1003");
    const peek = await app.inject({ method: "GET", url: `/api/play/duck-race/chat?room=${code}`, cookies: { hub_sid: outsider } });
    expect(peek.statusCode).toBe(403);
    const leaked = await post(outsider, "/api/play/duck-race/chat", { text: "I am not in this room", room: code });
    expect(leaked.statusCode).toBe(403);
    const roomChat = await post(maya, "/api/play/duck-race/chat", { text: "ready in here", room: code });
    expect(roomChat.statusCode).toBe(200);
    expect(recentBroadcasts().filter((item) => item.type === "chat").length).toBe(before);
    const main = await app.inject({ method: "GET", url: "/api/play/duck-race/chat", cookies: { hub_sid: host } });
    expect((main.json() as { messages: { body: string }[] }).messages.some((row) => row.body === "ready in here")).toBe(false);
    const waiting = await app.inject({ method: "GET", url: `/api/play/duck-race/rooms/${code}`, cookies: { hub_sid: maya } });
    expect(waiting.statusCode).toBe(200);
    const view = waiting.json() as { members: { id: string }[]; youAreHost: boolean; runId: string | null; status: string };
    expect(view.youAreHost).toBe(false);
    expect(view.runId).toBeNull();
    expect(view.members.map((member) => member.id).sort()).toEqual(["1001", "1002"]);

    const huge = await post(host, "/api/play/duck-race/rooms", { kind: "private", seats: 500 });
    expect((huge.json() as { room: { seats: number } }).room.seats).toBe(32);

    const started = await post(host, `/api/play/duck-race/rooms/${code}/start`);
    expect(started.statusCode).toBe(200);
    const startedBody = started.json() as { casual: boolean; names: string[]; id: string; runId: string };
    expect(startedBody.casual).toBe(true);
    expect(startedBody.names.length).toBeGreaterThanOrEqual(2);
    const live = await app.inject({ method: "GET", url: `/api/play/duck-race/rooms/${code}`, cookies: { hub_sid: maya } });
    expect((live.json() as { runId: string; status: string }).runId).toBe(startedBody.id);
    expect((live.json() as { status: string }).status).toBe("running");

    const hub = await app.inject({ method: "GET", url: "/api/play/duck-race/hub", cookies: { hub_sid: host } });
    expect((hub.json() as { stats: { racesPlayed: number } }).stats.racesPlayed).toBe(0);
  });

  it("counts tournament wins on the leaderboard and stores a backup", async () => {
    const host = await login("1001");
    await post(host, "/api/play/duck-race/me", { displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    await post(host, "/api/play/duck-race/dev/bots", { count: 1, readyRate: 1 });
    const started = await post(host, "/api/play/duck-race/lobby/start", {});
    const race = started.json() as { id: string };
    const recorded = await post(host, `/api/play/duck-race/run/${race.id}/results`, { champion: "Captain Jo", results: [] });
    expect(recorded.statusCode).toBe(200);

    const hub = await app.inject({ method: "GET", url: "/api/play/duck-race/hub", cookies: { hub_sid: host } });
    const body = hub.json() as { stats: { racesPlayed: number; championsCrowned: number }; champion: { name: string }; leaders: { name: string; wins: number; winRate: number; streak: number }[] };
    expect(body.stats.racesPlayed).toBe(1);
    expect(body.stats.championsCrowned).toBe(1);
    expect(body.champion.name).toBe("Captain Jo");
    const jo = body.leaders.find((row) => row.name === "Captain Jo");
    expect(jo).toMatchObject({ wins: 1, winRate: 100, streak: 1 });

    const board = await app.inject({ method: "GET", url: "/api/play/duck-race/leaderboard", cookies: { hub_sid: host } });
    expect((board.json() as { leaders: { badges: string[] }[] }).leaders[0]?.badges).toContain("champion");

    const backup = await post(host, "/api/play/admin/backups", {});
    expect(backup.statusCode).toBe(200);
    const made = backup.json() as { id: number; bytes: number };
    expect(made.bytes).toBeGreaterThan(0);
    const file = await app.inject({ method: "GET", url: `/api/play/admin/backups/${made.id}`, cookies: { hub_sid: host } });
    expect(file.statusCode).toBe(200);
    expect(file.body.length).toBeGreaterThan(100);
    const listed = await app.inject({ method: "GET", url: "/api/play/admin/backups", cookies: { hub_sid: host } });
    expect((listed.json() as { backups: { id: number }[] }).backups.some((row) => row.id === made.id)).toBe(true);
    expect(existsSync("/tmp/lucidhub-backups")).toBe(true);

    const maya = await login("1002");
    expect((await post(host, "/api/play/admin/staff", { id: "1002", role: "mod" })).statusCode).toBe(200);
    const modFile = await app.inject({ method: "GET", url: `/api/play/admin/backups/${made.id}`, cookies: { hub_sid: maya } });
    expect(modFile.statusCode).toBe(403);

    const first = createBackup("old", false);
    for (let i = 0; i < 14; i++) createBackup("newer", false);
    expect(existsSync(first.path)).toBe(false);
  });

  it("rejects forged results, locks the finish, and credits the champion by Discord id", async () => {
    const host = await login("1001");
    const outsider = await login("1004", "", "/play");
    await post(host, "/api/play/duck-race/me", { displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    await post(host, "/api/play/duck-race/admin/settings", { finalMode: "race", hazards: false });
    await post(host, "/api/play/duck-race/dev/bots", { count: 1, readyRate: 1 });
    const started = await post(host, "/api/play/duck-race/lobby/start", {});
    const race = started.json() as { id: string };
    const live = await app.inject({ method: "GET", url: `/api/play/duck-race/run/${race.id}`, cookies: { hub_sid: host } });
    const clock = live.json() as { startedAt: number; serverNow: number; finalMode: string; hazards: boolean };
    expect(clock.startedAt).toBeGreaterThan(0);
    expect(clock.serverNow).toBeGreaterThan(clock.startedAt - 1000);
    expect(clock.finalMode).toBe("race");
    expect(clock.hazards).toBe(false);

    const forged = await post(outsider, `/api/play/duck-race/run/${race.id}/results`, { champion: "Captain Jo", results: [] });
    expect(forged.statusCode).toBe(403);
    const missing = await post(host, `/api/play/duck-race/run/${race.id}/results`, { champion: "Not A Duck", results: [] });
    expect(missing.statusCode).toBe(400);

    expect((await post(host, "/api/play/admin/staff", { id: "1004", role: "mod" })).statusCode).toBe(200);
    const staff = await post(outsider, `/api/play/duck-race/run/${race.id}/results`, { champion: "Captain Jo", results: [] });
    expect(staff.statusCode).toBe(200);
    const again = await post(host, `/api/play/duck-race/run/${race.id}/results`, { champion: "Captain Jo", results: [] });
    expect(again.statusCode).toBe(409);

    db.prepare(`UPDATE play_events SET champion = ? WHERE id = ?`).run("Someone Else", race.id);
    const hub = await app.inject({ method: "GET", url: "/api/play/duck-race/hub", cookies: { hub_sid: host } });
    const jo = (hub.json() as { leaders: { id: string; name: string; wins: number }[]; champion: { name: string } }).leaders.find((row) => row.id === "1001");
    expect(jo).toMatchObject({ wins: 1, name: "Captain Jo" });
    expect((hub.json() as { champion: { name: string } }).champion.name).toBe("Captain Jo");

    resetLobby();
    const replay = await app.inject({ method: "GET", url: `/api/play/duck-race/run/${race.id}`, cookies: { hub_sid: host } });
    expect(replay.json()).toMatchObject({ replay: true, finalMode: "race", hazards: false, startedAt: clock.startedAt });
  });

  it("drops a player from this event only, so the next one lets them sit again", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    await post(host, "/api/play/duck-race/dev/bots", { count: 1, readyRate: 1 });
    const kicked = await post(host, "/api/play/duck-race/lobby/kick", { id: "1002" });
    expect(kicked.statusCode).toBe(200);
    const members = (kicked.json() as { members: { id: string }[] }).members.map((member) => member.id);
    expect(members).not.toContain("1002");
    const blocked = await post(maya, "/api/play/duck-race/lobby/ready", { ready: true });
    expect(blocked.statusCode).toBe(403);
    const me = await app.inject({ method: "GET", url: "/api/play/me", cookies: { hub_sid: maya } });
    expect(me.statusCode).toBe(200);

    const started = await post(host, "/api/play/duck-race/lobby/start", {});
    expect(started.statusCode).toBe(200);
    expect((started.json() as { names: string[] }).names).not.toContain("Maya");
    const back = await post(maya, "/api/play/duck-race/lobby/ready", { ready: true });
    expect(back.statusCode).toBe(200);
  });

  it("gives the default admin Discord IDs the admin role without making them the owner", async () => {
    expect(DEFAULT_ADMIN_DISCORD_IDS).toEqual(["275422867259260929", "356910723906928641"]);
    expect([...adminIdSet(undefined)]).toEqual(DEFAULT_ADMIN_DISCORD_IDS);
    expect([...adminIdSet("   ")]).toEqual(DEFAULT_ADMIN_DISCORD_IDS);
    expect(adminIdSet("100").has("275422867259260929")).toBe(false);

    for (const id of DEFAULT_ADMIN_DISCORD_IDS) config.adminDiscordIds.add(id);
    try {
      expect(roleOf("275422867259260929")).toBe("admin");
      expect(roleOf("356910723906928641")).toBe("admin");
      expect(roleOf("1001")).toBe("owner");
      const token = await login("275422867259260929");
      const dash = await app.inject({ method: "GET", url: "/api/overview", cookies: { hub_sid: token } });
      expect(dash.statusCode).toBe(200);
      const panel = await app.inject({ method: "GET", url: "/api/play/duck-race/admin/overview", cookies: { hub_sid: token } });
      expect(panel.statusCode).toBe(200);
      const me = await app.inject({ method: "GET", url: "/api/play/duck-race/me", cookies: { hub_sid: token } });
      expect(me.json()).toMatchObject({ role: "admin", isAdmin: true });
    } finally {
      for (const id of DEFAULT_ADMIN_DISCORD_IDS) config.adminDiscordIds.delete(id);
    }
  });
});
