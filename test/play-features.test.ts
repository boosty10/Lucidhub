import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { buildApp } from "../src/server/app.ts";
import type { Bot } from "../src/server/bot.ts";
import { chatRate } from "../src/server/platform/features.ts";
import { resetPlatform } from "../src/server/platform/reset.ts";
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

  async function login(id: string, extra = "") {
    const res = await app.inject({ method: "GET", url: `/auth/dev?id=${id}&next=/ducks${extra}` });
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
    const started = await post(host, `/api/play/duck-race/rooms/${code}/start`);
    expect(started.statusCode).toBe(200);
    expect((started.json() as { casual: boolean; names: string[] }).casual).toBe(true);
    expect((started.json() as { names: string[] }).names.length).toBeGreaterThanOrEqual(2);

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
  });
});
