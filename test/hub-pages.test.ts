import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/app.ts";
import type { Bot } from "../src/server/bot.ts";
import { ProcessManager } from "../src/server/processes.ts";
import { resetPlatform } from "../src/server/platform/reset.ts";
import { finishPlayEvent, insertPlayEvent } from "../src/server/platform/store.ts";

const fakeBot = { ready: () => false, status: async () => ({}), registerCommands: async () => {}, post: async () => {} } as unknown as Bot;

function cookieJar(res: { headers: { "set-cookie"?: string | string[] | undefined } }) {
  const raw = res.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const jar: Record<string, string> = {};
  for (const line of list) {
    const pair = line.split(";")[0] ?? "";
    const index = pair.indexOf("=");
    if (index > 0) jar[pair.slice(0, index)] = pair.slice(index + 1);
  }
  return jar;
}

describe("JFLO Games hub pages", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];

  beforeEach(async () => {
    resetPlatform();
    ({ app } = await buildApp(fakeBot, new ProcessManager()));
  });
  afterEach(async () => {
    await app.close();
  });

  async function login(id: string, next = "/play") {
    const res = await app.inject({ method: "GET", url: `/auth/dev?id=${id}&next=${encodeURIComponent(next)}` });
    return cookieJar(res).hub_sid ?? "";
  }

  async function csrf(token: string) {
    const res = await app.inject({ method: "GET", url: "/api/play/csrf", cookies: { hub_sid: token } });
    return (res.json() as { csrf: string }).csrf;
  }

  async function post(token: string, url: string, body: Record<string, unknown>) {
    return app.inject({
      method: "POST",
      url,
      cookies: { hub_sid: token },
      headers: { "x-csrf-token": await csrf(token) },
      payload: body,
    });
  }

  it("asks for Discord before showing the lobby", async () => {
    const page = await app.inject({ method: "GET", url: "/play" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Sign in with Discord");
    expect(page.body).toContain('aria-disabled="true"');
    expect(page.body).toContain("/auth/dev?id=1001");
    expect(page.body).toContain("JFLO");
  });

  it("renders the lobby from real games and hides management from players", async () => {
    const token = await login("1002");
    const page = await app.inject({ method: "GET", url: "/play", cookies: { hub_sid: token } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("PLAY. COMPETE.");
    expect(page.body).toContain("WIN TOGETHER.");
    expect(page.body).toContain("Duck Race");
    expect(page.body).toContain("UNO");
    expect(page.body).toContain("/play/uno");
    expect(page.body).toContain("Waiting for Host");
    expect(page.body).toContain("No active games right now.");
    expect(page.body).toContain("No upcoming events.");
    expect(page.body).toContain("No announcements yet.");
    expect(page.body).toContain("Maya");
    expect(page.body).not.toContain("Player One");
    expect(page.body).not.toContain("Poker Night");
    expect(page.body).not.toContain("Host Dashboard");
    expect(page.body).not.toContain("Admin Dashboard");
    expect(page.body).not.toContain('class="count"');
    expect(page.body).toContain('id="navToggle"');
    const css = await app.inject({ method: "GET", url: "/platform/hub.css" });
    expect(css.statusCode).toBe(200);
    expect(css.body).toContain("--pink");
    const art = await app.inject({ method: "GET", url: "/platform/art/hero.jpg" });
    expect(art.statusCode).toBe(200);
  });

  it("shows the host desk to staff and the admin desk only to hub admins", async () => {
    const host = await login("1001");
    const hostPage = await app.inject({ method: "GET", url: "/play", cookies: { hub_sid: host } });
    expect(hostPage.body).toContain("Host Dashboard");
    expect(hostPage.body).toContain("/ducks/admin");
    expect(hostPage.body).not.toContain("Admin Dashboard");

    const admin = await login("100");
    const adminPage = await app.inject({ method: "GET", url: "/play", cookies: { hub_sid: admin } });
    expect(adminPage.body).toContain("Admin Dashboard");
    expect(adminPage.body).toContain("Host Dashboard");
  });

  it("keeps empty pages empty and saves a notify preference", async () => {
    const token = await login("1002");
    const events = await app.inject({ method: "GET", url: "/play/events", cookies: { hub_sid: token } });
    expect(events.body).toContain("No event scheduled");
    expect(events.body).toContain("Enable Event Reminders");
    const giveaways = await app.inject({ method: "GET", url: "/play/giveaways", cookies: { hub_sid: token } });
    expect(giveaways.body).toContain("No community draw is open");
    expect(giveaways.body).toContain("No entry open");
    expect(giveaways.body).not.toContain("Enter giveaway");
    const board = await app.inject({ method: "GET", url: "/play/leaderboards", cookies: { hub_sid: token } });
    expect(board.body).toContain("Hall of");
    expect(board.body).toContain("fame");
    expect(board.body).toContain("Not yet ranked");
    const profile = await app.inject({ method: "GET", url: "/play/profile", cookies: { hub_sid: token } });
    expect(profile.body).toContain("No game history yet.");
    expect(profile.body).toContain("No achievements yet.");
    expect(profile.body).toContain('id="displayName"');

    const saved = await post(token, "/api/play/me", { displayName: 'Maya "Ace"' });
    expect(saved.statusCode).toBe(200);
    const renamed = await app.inject({ method: "GET", url: "/play/profile", cookies: { hub_sid: token } });
    expect(renamed.body).toContain("Maya &quot;Ace&quot;");
    expect(renamed.body).not.toContain('value="Maya "Ace""');

    const on = await post(token, "/api/play/notify", { on: true });
    expect(on.json()).toEqual({ on: true });
    const hub = await app.inject({ method: "GET", url: "/api/play/hub", cookies: { hub_sid: token } });
    const body = hub.json() as { me: { notify: boolean }; stats: { gamesAvailable: number; activeRooms: number; yourEntries: number; tournaments: number }; notifications: unknown[]; games: { id: string }[] };
    expect(body.me.notify).toBe(true);
    expect(body.stats).toEqual({ gamesAvailable: 3, activeRooms: 0, yourEntries: 0, tournaments: 0 });
    expect(body.notifications).toEqual([]);
    expect(body.games.map((game) => game.id)).toEqual(["duck-race", "monopoly", "uno"]);
    const lobby = await app.inject({ method: "GET", url: "/play", cookies: { hub_sid: token } });
    expect(lobby.body).toContain("You're on the list");
  });

  it("ranks a real winner and leaves seeded bots off the board", async () => {
    const token = await login("1001", "/ducks");
    await post(token, "/api/play/duck-race/me", { displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    await post(token, "/api/play/duck-race/dev/bots", { count: 1, readyRate: 1 });
    const started = await post(token, "/api/play/duck-race/lobby/start", {});
    expect(started.statusCode).toBe(200);
    const race = started.json() as { id: string };
    const recorded = await post(token, `/api/play/duck-race/run/${race.id}/results`, { champion: "Captain Jo", results: [] });
    expect(recorded.statusCode).toBe(200);

    const board = await app.inject({ method: "GET", url: "/play/leaderboards", cookies: { hub_sid: token } });
    expect(board.body).toContain("Captain Jo");
    expect(board.body).toContain("110 pts");
    expect(board.body).not.toContain("Player One");
    const profile = await app.inject({ method: "GET", url: "/play/profile", cookies: { hub_sid: token } });
    expect(profile.body).toContain("Champion");
    expect(profile.body).toContain(">Win<");
    expect(board.body).not.toContain("Player 1");
  });

  it("pages a hundred-player board without rendering every row", async () => {
    const token = await login("1001");
    const players = Array.from({ length: 100 }, (_, i) => ({ id: String(3000 + i), name: `Racer ${i + 1}` }));
    insertPlayEvent("duck-race", { id: "bulk1", title: "Bulk Cup", seed: 7, names: players.map((p) => p.name), startedAt: Date.now() }, { players, names: players.map((p) => p.name) });
    finishPlayEvent("bulk1", players[0]!.name, players[0]!.id, []);
    const startedAt = Date.now();
    const hub = await app.inject({ method: "GET", url: "/api/play/hub?limit=40", cookies: { hub_sid: token } });
    expect(Date.now() - startedAt).toBeLessThan(1000);
    const data = hub.json() as { board: { total: number; rows: { name: string; points: number; rank: number }[] } };
    expect(data.board.total).toBe(100);
    expect(data.board.rows).toHaveLength(40);
    expect(data.board.rows[0]).toMatchObject({ name: "Racer 1", points: 110, rank: 1 });
    const page = await app.inject({ method: "GET", url: "/play/leaderboards", cookies: { hub_sid: token } });
    expect(page.body).toContain('data-rank="1"');
    expect(page.body).toContain('data-rank="40"');
    expect(page.body).not.toContain('data-rank="41"');
    expect(page.body).toContain('id="boardMore"');
  });

  it("keeps a filtered leaderboard filtered on the next page", async () => {
    const token = await login("1001");
    const novas = Array.from({ length: 50 }, (_, i) => ({ id: String(4100 + i), name: `Nova ${i + 1}` }));
    const orbits = Array.from({ length: 40 }, (_, i) => ({ id: String(6100 + i), name: `Orbit ${i + 1}` }));
    const players = [...novas, ...orbits];
    insertPlayEvent(
      "duck-race",
      { id: "split1", title: "Split Cup", seed: 3, names: players.map((p) => p.name), startedAt: Date.now() },
      { players, names: players.map((p) => p.name) },
    );
    finishPlayEvent("split1", novas[0]!.name, novas[0]!.id, []);

    const first = await app.inject({ method: "GET", url: "/api/play/hub?q=Nova&limit=40&offset=0", cookies: { hub_sid: token } });
    const page1 = first.json() as { board: { total: number; rows: { name: string }[] } };
    expect(page1.board.total).toBe(50);
    expect(page1.board.rows).toHaveLength(40);
    expect(page1.board.rows.every((row) => row.name.startsWith("Nova"))).toBe(true);

    const second = await app.inject({ method: "GET", url: "/api/play/hub?q=Nova&limit=40&offset=40", cookies: { hub_sid: token } });
    const page2 = second.json() as { board: { total: number; rows: { name: string }[] } };
    expect(page2.board.total).toBe(50);
    expect(page2.board.rows).toHaveLength(10);
    expect(page2.board.rows.every((row) => row.name.startsWith("Nova"))).toBe(true);

    const html = await app.inject({ method: "GET", url: "/play/leaderboards?q=Nova", cookies: { hub_sid: token } });
    expect(html.body).toContain('data-q="Nova"');
    expect(html.body).toContain('id="boardMore"');
    expect(html.body).not.toContain("Orbit");

    const source = readFileSync(new URL("../src/platform/public/hub.js", import.meta.url), "utf8");
    expect(source).toContain('params.set("q", q)');
  });
});
