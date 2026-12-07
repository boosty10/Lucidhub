import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/app.ts";
import type { Bot } from "../src/server/bot.ts";
import { ProcessManager } from "../src/server/processes.ts";
import { resetPlatform } from "../src/server/platform/reset.ts";
import { rateState } from "../src/server/platform/security.ts";
import { countCosmetics, countUsers } from "../src/server/platform/store.ts";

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

describe("hosted games", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];

  beforeEach(async () => {
    resetPlatform();
    ({ app } = await buildApp(fakeBot, new ProcessManager()));
  });
  afterEach(async () => {
    await app.close();
  });

  async function login(id: string, extra = "") {
    const res = await app.inject({ method: "GET", url: `/auth/dev?id=${id}${extra}` });
    const jar = cookieJar(res);
    return { res, token: jar.hub_sid ?? "", jar };
  }

  async function csrf(token: string) {
    const res = await app.inject({ method: "GET", url: "/api/play/csrf", cookies: { hub_sid: token } });
    return (res.json() as { csrf: string }).csrf;
  }

  async function post(token: string, url: string, body: Record<string, unknown> | unknown[]) {
    return app.inject({
      method: "POST",
      url,
      cookies: { hub_sid: token },
      headers: { "x-csrf-token": await csrf(token) },
      payload: body,
    });
  }

  it("shows one Discord login and keeps session cookies httpOnly", async () => {
    const page = await app.inject({ method: "GET", url: "/ducks" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Sign in with Discord");
    expect(page.body).toContain('aria-disabled="true"');
    expect(page.body).toContain("/auth/dev?id=1001");
    const headers = await app.inject({ method: "GET", url: "/api/play/config" });
    expect(headers.headers["x-content-type-options"]).toBe("nosniff");
    expect(headers.headers["x-frame-options"]).toBe("SAMEORIGIN");

    const signed = await login("1001", "&next=/ducks");
    expect(signed.res.statusCode).toBe(302);
    expect(signed.res.headers.location).toBe("/ducks");
    expect(String(signed.res.headers["set-cookie"]).toLowerCase()).toContain("httponly");
    const me = await app.inject({ method: "GET", url: "/api/play/duck-race/me", cookies: { hub_sid: signed.token } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ id: "1001", role: "owner" });
    const dashboard = await app.inject({ method: "GET", url: "/api/overview", cookies: { hub_sid: signed.token } });
    expect(dashboard.statusCode).toBe(401);
  });

  it("saves one duck per Discord account and keeps the look", async () => {
    const { token } = await login("1001");
    const saved = await post(token, "/api/play/duck-race/me", { displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    const again = await app.inject({ method: "GET", url: "/api/play/duck-race/me", cookies: { hub_sid: token } });
    expect(again.json()).toMatchObject({ displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    await post(token, "/api/play/duck-race/me", { displayName: "Captain Jo", colorId: "mint", accessoryId: "halo" });
    expect(countUsers("1001")).toBe(1);
    expect(countCosmetics("1001", "duck-race")).toBe(1);
  });

  it("rejects a look change that has no CSRF token", async () => {
    const { token } = await login("1001");
    await post(token, "/api/play/duck-race/me", { displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    const rejected = await app.inject({
      method: "POST",
      url: "/api/play/duck-race/me",
      cookies: { hub_sid: token },
      payload: { displayName: "Hacker" },
    });
    expect(rejected.statusCode).toBe(403);
    expect(rejected.json()).toMatchObject({ error: "csrf" });
    const me = await app.inject({ method: "GET", url: "/api/play/duck-race/me", cookies: { hub_sid: token } });
    expect(me.json()).toMatchObject({ displayName: "Captain Jo" });
  });

  it("marks ready, starts from the server lobby, and shares one seed", async () => {
    const host = await login("1001", "&next=/ducks");
    const maya = await login("1002", "&next=/ducks/lobby");
    const ready = await post(maya.token, "/api/play/duck-race/lobby/ready", { ready: true });
    expect(ready.statusCode).toBe(200);
    expect((ready.json() as { readyCount: number }).readyCount).toBeGreaterThan(0);

    await post(host.token, "/api/play/duck-race/me", { displayName: "Captain Jo", colorId: "cherry", accessoryId: "crown" });
    const seeded = await post(host.token, "/api/play/duck-race/dev/bots", [
      { displayName: "Rico", colorId: "mint", accessoryId: "cowboy-hat", ready: true },
    ]);
    expect(seeded.statusCode).toBe(200);
    const started = await post(host.token, "/api/play/duck-race/lobby/start", {});
    expect(started.statusCode).toBe(200);
    const race = started.json() as { id: string; seed: number; names: string[]; looks: Record<string, { colorId: string; accessoryId: string }> };
    expect(race.seed).toEqual(expect.any(Number));
    expect(new Set(race.names).size).toBe(race.names.length);
    expect(race.looks["Captain Jo"]).toEqual({ colorId: "cherry", accessoryId: "crown" });
    const seen = await app.inject({ method: "GET", url: `/api/play/duck-race/run/${race.id}`, cookies: { hub_sid: maya.token } });
    expect(seen.statusCode).toBe(200);
    expect(seen.json()).toMatchObject({ id: race.id, seed: race.seed });
    const asHost = await app.inject({ method: "GET", url: `/api/play/duck-race/run/${race.id}`, cookies: { hub_sid: host.token } });
    expect(asHost.json()).toMatchObject({ viewer: "Captain Jo", seed: race.seed });
  });

  it("paginates a large lobby and keeps the You card", async () => {
    const { token } = await login("1001", "&next=/ducks");
    const seeded = await post(token, "/api/play/duck-race/dev/bots", { count: 149, readyRate: 1 });
    expect((seeded.json() as { total: number }).total).toBeGreaterThanOrEqual(150);
    const page = await app.inject({ method: "GET", url: "/api/play/duck-race/lobby?limit=40", cookies: { hub_sid: token } });
    const body = page.json() as { total: number; members: { displayName: string }[]; you: { id: string } };
    expect(body.total).toBeGreaterThanOrEqual(150);
    expect(body.members.length).toBeLessThanOrEqual(40);
    expect(body.you.id).toBe("1001");
    const found = await app.inject({ method: "GET", url: "/api/play/duck-race/lobby?q=Player%2042", cookies: { hub_sid: token } });
    expect((found.json() as { members: { displayName: string }[] }).members.some((member) => member.displayName.includes("42"))).toBe(true);
  });

  it("hides admin from players and limits mods", async () => {
    const host = await login("1001", "&next=/ducks");
    const maya = await login("1002", "&next=/ducks");
    const page = await app.inject({ method: "GET", url: "/ducks/admin", cookies: { hub_sid: maya.token } });
    expect(page.statusCode).toBe(403);
    expect(page.body).toMatch(/don't have access/i);
    const overview = await app.inject({ method: "GET", url: "/api/play/duck-race/admin/overview", cookies: { hub_sid: maya.token } });
    expect(overview.statusCode).toBe(403);

    const staff = await post(host.token, "/api/play/admin/staff", { id: "1002", role: "mod" });
    expect(staff.statusCode).toBe(200);
    expect(staff.json()).toMatchObject({ role: "mod" });
    const role = await app.inject({ method: "GET", url: "/api/play/me", cookies: { hub_sid: maya.token } });
    expect(role.json()).toMatchObject({ role: "mod" });
    expect((await post(maya.token, "/api/play/duck-race/admin/settings", { title: "Hijack" })).statusCode).toBe(403);
    expect((await post(maya.token, "/api/play/duck-race/lobby/start", {})).statusCode).toBe(403);
    const locked = await post(maya.token, "/api/play/duck-race/lobby/lock", { locked: true });
    expect(locked.statusCode).toBe(200);
    expect(locked.json()).toMatchObject({ locked: true });
    await post(maya.token, "/api/play/duck-race/lobby/lock", { locked: false });
    const audit = await app.inject({ method: "GET", url: "/api/play/admin/audit", cookies: { hub_sid: host.token } });
    const actions = ((audit.json() as { entries: { action: string }[] }).entries ?? []).map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(["set_staff", "lock_lobby"]));

    const removed = await post(host.token, "/api/play/duck-race/lobby/kick", { id: "1002" });
    expect(removed.statusCode).toBe(200);
    const still = await app.inject({ method: "GET", url: "/api/play/me", cookies: { hub_sid: maya.token } });
    expect(still.statusCode).toBe(200);
    const ids = ((removed.json() as { members: { id: string }[] }).members ?? []).map((member) => member.id);
    expect(ids).not.toContain("1002");
  });

  it("blocks a second account on the same IP until staff approve it", async () => {
    const host = await login("1001", "&ip=10.0.0.8&next=/ducks");
    const alt = await login("1002", "&ip=10.0.0.8&next=/ducks/lobby");
    expect(String(alt.res.headers.location)).toContain("error=ip");
    const flags = await app.inject({ method: "GET", url: "/api/play/admin/security?status=pending", cookies: { hub_sid: host.token } });
    const pending = (flags.json() as { flags: { id: string; type: string; accountId: string; ipHash: string | null }[] }).flags;
    const ipFlag = pending.find((flag) => flag.type === "same_ip" && flag.accountId === "1002");
    expect(ipFlag).toBeTruthy();
    expect(JSON.stringify(flags.json())).not.toContain("10.0.0.8");
    const field = await app.inject({ method: "GET", url: "/api/play/duck-race/lobby?limit=80", cookies: { hub_sid: host.token } });
    expect((field.json() as { members: { id: string }[] }).members.map((member) => member.id)).not.toContain("1002");

    const approved = await post(host.token, "/api/play/admin/security/approve", { id: ipFlag!.id, note: "household" });
    expect(approved.statusCode).toBe(200);
    const again = await login("1002", "&ip=10.0.0.8&next=/ducks/lobby");
    expect(String(again.res.headers.location)).not.toContain("error=");
    const after = await app.inject({ method: "GET", url: "/api/play/duck-race/lobby?limit=80", cookies: { hub_sid: host.token } });
    expect((after.json() as { members: { id: string }[] }).members.map((member) => member.id)).toContain("1002");
  });

  it("flags a second account on the same device and a too-new account", async () => {
    const host = await login("1001", "&ip=10.1.0.1&device=shared-device-9&next=/ducks");
    const device = await login("1003", "&device=shared-device-9&ip=10.1.0.2&next=/ducks");
    expect(String(device.res.headers.location)).toContain("error=device");
    const young = await login("1004", "&ageDays=1&ip=10.2.0.4&next=/ducks");
    expect(String(young.res.headers.location)).toContain("error=age");
    const flags = await app.inject({ method: "GET", url: "/api/play/admin/security?status=pending", cookies: { hub_sid: host.token } });
    const pending = (flags.json() as { flags: { type: string; accountId: string }[] }).flags;
    expect(pending.some((flag) => flag.type === "same_device" && flag.accountId === "1003")).toBe(true);
    expect(pending.some((flag) => flag.type === "new_account" && flag.accountId === "1004")).toBe(true);
  });

  it("rate limits login attempts", async () => {
    rateState.max = 3;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await app.inject({ method: "GET", url: "/auth/dev?id=1008&next=/ducks", headers: { "x-forwarded-for": "203.0.113.50" } });
      statuses.push(res.statusCode);
    }
    expect(statuses[0]).not.toBe(429);
    expect(statuses).toContain(429);
  });

  it("lists Monopoly, gates its launch, and serves every runtime asset from nested pages", async () => {
    const games = await app.inject({ method: "GET", url: "/api/play/games" });
    expect(games.json().games).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "monopoly", path: "/play/monopoly", minPlayers: 2, maxPlayers: 6, skeleton: false }),
    ]));
    const anonymous = await app.inject({ method: "GET", url: "/play/monopoly" });
    expect(anonymous.body).toContain("Sign in with Discord");
    expect(anonymous.body).not.toContain('id="app"');
    const { token } = await login("1001", "&next=/play/monopoly");
    const directory = await app.inject({ method: "GET", url: "/play", cookies: { hub_sid: token } });
    expect(directory.body).toContain('href="/play/monopoly"');
    const catalog = await app.inject({ method: "GET", url: "/play/games?q=monopoly", cookies: { hub_sid: token } });
    expect(catalog.body).toContain('href="/play/monopoly"');
    expect(catalog.body).toContain("Local table");
    const hub = await app.inject({ method: "GET", url: "/api/play/hub", cookies: { hub_sid: token } });
    expect(hub.json().games).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "monopoly", badge: "local" }),
    ]));
    for (const url of ["/play/monopoly", "/play/monopoly/lobby", "/play/monopoly/run/local"]) {
      const page = await app.inject({ method: "GET", url, cookies: { hub_sid: token } });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('<base href="/play/monopoly/assets/">');
      expect(page.body).toContain('src="game.js"');
      expect(page.body).toContain('href="/play"');
    }
    for (const [file, type] of [["styles.css", "text/css"], ["game.js", "javascript"], ["jflo-logo.png", "image/png"]]) {
      const asset = await app.inject({ method: "GET", url: `/play/monopoly/assets/${file}` });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers["content-type"]).toContain(type);
      expect(asset.rawPayload.length).toBeGreaterThan(100);
    }
    await post(token, "/api/play/monopoly/dev/bots", { count: 1, readyRate: 1 });
    const sharedStart = await post(token, "/api/play/monopoly/lobby/start", {});
    expect(sharedStart.statusCode).toBe(409);
    expect(sharedStart.json().error).toContain("local table");
  });

  it("registers the example module and starts it through the same lobby", async () => {
    const configRes = await app.inject({ method: "GET", url: "/api/play/config" });
    const ids = ((configRes.json() as { games: { id: string; skeleton?: boolean }[] }).games ?? []).map((game) => game.id);
    expect(ids).toEqual(expect.arrayContaining(["duck-race", "example"]));
    const { token } = await login("1001", "&next=/play/example");
    await post(token, "/api/play/example/dev/bots", { count: 1, readyRate: 1 });
    const started = await post(token, "/api/play/example/lobby/start", {});
    expect(started.statusCode).toBe(200);
    const run = started.json() as { id: string; seed: number; names: string[] };
    expect(run.seed).toEqual(expect.any(Number));
    expect(new Set(run.names).size).toBe(run.names.length);
    expect(run.names.length).toBeGreaterThanOrEqual(2);
  });
});
