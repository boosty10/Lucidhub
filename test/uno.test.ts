import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/app.ts";
import type { Bot } from "../src/server/bot.ts";
import { ProcessManager } from "../src/server/processes.ts";
import { resetPlatform } from "../src/server/platform/reset.ts";
import { buildDeck } from "../games/uno/logic/deck.ts";
import {
  callUno,
  catchUno,
  createGame,
  drawCard,
  isPlayable,
  playCard,
  playCards,
} from "../games/uno/logic/engine.ts";
import { dealGame } from "../games/uno/match.ts";
import { sameNumberMates } from "../games/uno/drop.ts";
import { nextOccurrence } from "../games/uno/series.ts";
import { planGroups } from "../games/uno/tournament.ts";
import { simulateCrowd } from "../games/uno/simulate.ts";
import { db } from "../src/server/db.ts";
import type { Card, CardColor, ClientGameState } from "../games/uno/logic/types.ts";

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

function signature(cards: Card[]) {
  return cards.map((card) => `${card.color ?? "WILD"}:${card.value}`).join(",");
}

describe("UNO rules", () => {
  it("builds a 108-card deck and deals seven cards each from a shared seed", () => {
    const deck = buildDeck();
    expect(deck).toHaveLength(108);
    expect(deck.filter((card) => card.value === "WILD")).toHaveLength(4);
    expect(deck.filter((card) => card.value === "WILD_DRAW_FOUR")).toHaveLength(4);
    const players = [
      { userId: "a", username: "Ada" },
      { userId: "b", username: "Bea" },
    ];
    const first = dealGame("t1", players, 42, 30_000);
    const second = dealGame("t2", players, 42, 30_000);
    expect(first.phase).toBe("PLAYING");
    expect(first.players[0]?.hand).toHaveLength(7);
    expect(first.players[1]?.hand).toHaveLength(7);
    expect(first.discardPile).toHaveLength(1);
    expect(first.discardPile[0]?.color).not.toBeNull();
    expect(signature(first.players[0]?.hand ?? [])).toBe(signature(second.players[0]?.hand ?? []));
    expect(signature(first.drawPile)).toBe(signature(second.drawPile));
    const other = dealGame("t3", players, 99, 30_000);
    expect(signature(first.players[0]?.hand ?? [])).not.toBe(signature(other.players[0]?.hand ?? []));
  });

  it("enforces turn order, color, skip, stacking, UNO, and a last-card win", () => {
    const state = createGame("table", [
      { userId: "a", username: "Ada" },
      { userId: "b", username: "Bea" },
      { userId: "c", username: "Cid" },
    ]);
    const ada = state.players[0]!;
    const off = playCard(state, "b", ada.hand[0]!.id);
    expect(off.error).toMatch(/not your turn/i);

    ada.hand = [{ id: "nope", color: "BLUE", value: "9" }];
    state.currentColor = "RED";
    state.discardPile.push({ id: "top", color: "RED", value: "1" });
    expect(playCard(state, "a", "nope").error).toMatch(/can't be played/i);

    ada.hand = [
      { id: "skip", color: "RED", value: "SKIP" },
      { id: "keep", color: "RED", value: "3" },
    ];
    expect(playCard(state, "a", "skip").error).toBeUndefined();
    expect(state.turnIndex).toBe(2);

    const cid = state.players[state.turnIndex]!;
    cid.hand = [
      { id: "plus", color: "RED", value: "DRAW_TWO" },
      { id: "keep2", color: "RED", value: "4" },
    ];
    state.currentColor = "RED";
    expect(playCard(state, cid.userId, "plus").error).toBeUndefined();
    expect(state.pendingDraw).toBe(2);
    const bea = state.players[state.turnIndex]!;
    bea.hand.push({ id: "stack", color: "YELLOW", value: "DRAW_TWO" });
    expect(playCard(state, bea.userId, "stack").error).toBeUndefined();
    expect(state.pendingDraw).toBe(4);
    const stuck = state.players[state.turnIndex]!;
    const before = stuck.hand.length;
    expect(drawCard(state, stuck.userId).error).toBeUndefined();
    expect(stuck.hand.length).toBe(before + 4);
    expect(state.pendingDraw).toBe(0);

    const wild = createGame("wild", [
      { userId: "a", username: "Ada" },
      { userId: "b", username: "Bea" },
    ]);
    wild.players[0]!.hand = [{ id: "w", color: null, value: "WILD", chosenColor: null }];
    expect(playCard(wild, "a", "w").error).toMatch(/color/i);
    expect(playCard(wild, "a", "w", "GREEN" satisfies CardColor).error).toBeUndefined();
    expect(wild.currentColor).toBe("GREEN");

    const uno = createGame("uno", [
      { userId: "a", username: "Ada" },
      { userId: "b", username: "Bea" },
    ]);
    uno.players[1]!.hand = [{ id: "only", color: "RED", value: "5" }];
    uno.players[1]!.saidUno = false;
    expect(catchUno(uno, "a", "b").error).toBeUndefined();
    expect(uno.players[1]!.hand.length).toBe(3);
    uno.players[0]!.hand = [uno.players[0]!.hand[0]!];
    expect(callUno(uno, "a").error).toBeUndefined();
    expect(uno.players[0]!.saidUno).toBe(true);

    const finish = createGame("win", [
      { userId: "a", username: "Ada" },
      { userId: "b", username: "Bea" },
    ]);
    const starter = finish.discardPile[0]!;
    const winning: Card = { id: "last", color: starter.color!, value: starter.value as "1" };
    finish.players[0]!.hand = [winning];
    expect(isPlayable(winning, finish)).toBe(true);
    const done = playCard(finish, "a", "last");
    expect(done.error).toBeUndefined();
    expect(finish.phase).toBe("FINISHED");
    expect(finish.winnerUserId).toBe("a");

    const drop = createGame("drop", [
      { userId: "a", username: "Ada" },
      { userId: "b", username: "Bea" },
    ]);
    drop.currentColor = "RED";
    drop.discardPile.push({ id: "red1", color: "RED", value: "1" });
    drop.players[0]!.hand = [
      { id: "g1", color: "GREEN", value: "1" },
      { id: "b1", color: "BLUE", value: "1" },
    ];
    expect(playCards(drop, "a", ["g1", "b1"]).error).toBeUndefined();
    expect(drop.currentColor).toBe("BLUE");
    expect(drop.players[0]!.hand).toHaveLength(0);
    expect(drop.phase).toBe("FINISHED");
  });
});

describe("UNO on the hub", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];

  beforeEach(async () => {
    resetPlatform();
    ({ app } = await buildApp(fakeBot, new ProcessManager()));
  });
  afterEach(async () => {
    await app.close();
  });

  async function login(id: string, next = "/play/uno") {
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

  it("registers UNO on the lobby card and serves the play screen", async () => {
    const configRes = await app.inject({ method: "GET", url: "/api/play/config" });
    const games = (configRes.json() as { games: { id: string; name: string; path: string; skeleton?: boolean }[] }).games;
    expect(games).toEqual(expect.arrayContaining([expect.objectContaining({ id: "uno", name: "UNO", path: "/play/uno", skeleton: false })]));
    const token = await login("1002", "/play");
    const lobby = await app.inject({ method: "GET", url: "/play", cookies: { hub_sid: token } });
    expect(lobby.body).toContain("UNO");
    expect(lobby.body).toContain('href="/play/uno"');
    expect(lobby.body).toContain("/platform/art/cards.jpg");
    const home = await app.inject({ method: "GET", url: "/play/uno", cookies: { hub_sid: token } });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain("Create room");
    expect(home.body).toContain("UNO-XXXX");
    expect(home.body).toContain("/platform/theme.css");
    const css = await app.inject({ method: "GET", url: "/play/uno/assets/uno.css" });
    expect(css.statusCode).toBe(200);
    expect(css.body).toContain(".felt");
  });

  it("opens a room, lists it in Live Now, and hides the other hand", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const room = await post(host, "/api/play/uno/rooms", { kind: "private", seats: 4, fillBots: false });
    expect(room.statusCode).toBe(200);
    const code = (room.json() as { room: { code: string; seats: number } }).room.code;
    expect(code).toMatch(/^UNO-[A-Z0-9]{4}$/);
    expect((room.json() as { room: { seats: number } }).room.seats).toBe(4);
    const capped = await post(host, "/api/play/uno/rooms", { kind: "private", seats: 40 });
    expect((capped.json() as { room: { seats: number } }).room.seats).toBe(10);

    const joined = await post(maya, "/api/play/uno/rooms/join", { code });
    expect(joined.statusCode).toBe(200);
    const hub = await app.inject({ method: "GET", url: "/api/play/hub", cookies: { hub_sid: host } });
    const live = (hub.json() as { live: { title: string; detail: string; href: string }[]; games: { id: string; art: string; badge: string }[] }).live;
    expect(live.some((item) => item.title === "UNO" && item.detail.includes(code))).toBe(true);
    expect((hub.json() as { games: { id: string; art: string }[] }).games.find((game) => game.id === "uno")?.art).toBe("cards");
    const page = await app.inject({ method: "GET", url: "/play", cookies: { hub_sid: host } });
    expect(page.body).toContain(code);
    expect(page.body).toContain("Your room");

    const started = await post(host, `/api/play/uno/rooms/${code}/start`, {});
    expect(started.statusCode).toBe(200);
    const match = started.json() as { id: string; casual: boolean; names: string[] };
    expect(match.casual).toBe(true);
    expect(match.names).toEqual(expect.arrayContaining(["Host", "Maya"]));
    const quiet = await app.inject({ method: "GET", url: "/api/play/uno/hub", cookies: { hub_sid: host } });
    expect((quiet.json() as { stats: { racesPlayed: number } }).stats.racesPlayed).toBe(0);

    const hostView = await app.inject({ method: "GET", url: `/api/play/uno/match/${match.id}`, cookies: { hub_sid: host } });
    const mayaView = await app.inject({ method: "GET", url: `/api/play/uno/match/${match.id}`, cookies: { hub_sid: maya } });
    const asHost = hostView.json() as ClientGameState;
    const asMaya = mayaView.json() as ClientGameState;
    expect(asHost.you?.hand).toHaveLength(7);
    expect(asMaya.you?.hand).toHaveLength(7);
    const hostJson = JSON.stringify(asHost);
    for (const card of asMaya.you?.hand ?? []) expect(hostJson).not.toContain(card.id);
    const outsider = await login("1003", "/play");
    const watching = await app.inject({ method: "GET", url: `/api/play/uno/match/${match.id}`, cookies: { hub_sid: outsider } });
    expect((watching.json() as ClientGameState).you).toBeNull();
    const snooped = await post(outsider, `/api/play/uno/match/${match.id}`, { action: "draw" });
    expect(snooped.statusCode).toBe(403);

    const forged = await post(host, `/api/play/uno/run/${match.id}/results`, { champion: "Host", results: [] });
    expect(forged.statusCode).toBe(409);

    const refused = await post(host, `/api/play/uno/match/${match.id}`, { action: "play", cardId: "not-a-real-card" });
    expect(refused.statusCode).toBe(400);
    const run = await app.inject({ method: "GET", url: `/api/play/uno/run/${match.id}`, cookies: { hub_sid: host } });
    const body = JSON.stringify(run.json());
    expect(body).not.toContain("drawPile");
    const screen = await app.inject({ method: "GET", url: `/play/uno/run/${match.id}`, cookies: { hub_sid: host } });
    expect(screen.body).toContain("mountTable");
    expect(screen.body).toContain("uno.css");
  });

  it("records a lobby match on the leaderboard and refuses a made-up winner", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    await post(host, "/api/play/uno/admin/settings", { turnSeconds: 120 });
    const started = await post(host, "/api/play/uno/lobby/start", {});
    expect(started.statusCode).toBe(200);
    const id = (started.json() as { id: string }).id;
    const early = await post(host, `/api/play/uno/run/${id}/results`, { champion: "Maya", results: [] });
    expect(early.statusCode).toBe(409);
    expect((early.json() as { error: string }).error).toBe("not_finished");
    const tokens: Record<string, string> = { "1001": host, "1002": maya };

    let winner = "";
    for (let step = 0; step < 800; step++) {
      const probe = await app.inject({ method: "GET", url: `/api/play/uno/match/${id}`, cookies: { hub_sid: host } });
      const view = probe.json() as ClientGameState & { winnerName: string | null };
      if (view.phase === "FINISHED") {
        winner = view.winnerName ?? "";
        break;
      }
      const seat = view.players[view.turnIndex];
      if (!seat) throw new Error("no seat");
      const token = tokens[seat.userId];
      if (!token) throw new Error("unexpected player");
      const mineRes = await app.inject({ method: "GET", url: `/api/play/uno/match/${id}`, cookies: { hub_sid: token } });
      const mine = mineRes.json() as ClientGameState;
      const hand = mine.you?.hand ?? [];
      const legal = hand.filter((card) => isPlayable(card, clientAsState(mine)));
      let res;
      if (mine.pendingDraw > 0) {
        const stack = legal[0];
        res = stack
          ? await post(token, `/api/play/uno/match/${id}`, { action: "play", cardId: stack.id, color: "RED", declareUno: hand.length === 2 })
          : await post(token, `/api/play/uno/match/${id}`, { action: "draw" });
      } else if (mine.hasDrawnThisTurn) {
        const drawn = hand.find((card) => card.id === mine.you?.drawnCardId);
        res = drawn && isPlayable(drawn, clientAsState(mine))
          ? await post(token, `/api/play/uno/match/${id}`, { action: "play", cardId: drawn.id, color: "RED", declareUno: true })
          : await post(token, `/api/play/uno/match/${id}`, { action: "pass" });
      } else if (legal[0]) {
        res = await post(token, `/api/play/uno/match/${id}`, {
          action: "play",
          cardId: legal[0].id,
          color: "RED",
          declareUno: hand.length === 2,
        });
      } else {
        res = await post(token, `/api/play/uno/match/${id}`, { action: "draw" });
      }
      if (res.statusCode !== 200) throw new Error(`move ${step} failed ${res.statusCode} ${res.body}`);
    }
    expect(winner === "Host" || winner === "Maya").toBe(true);

    const board = await app.inject({ method: "GET", url: "/api/play/uno/leaderboard", cookies: { hub_sid: host } });
    const leaders = (board.json() as { leaders: { name: string; wins: number }[] }).leaders;
    expect(leaders.find((row) => row.name === winner)?.wins).toBe(1);
    const hub = await app.inject({ method: "GET", url: "/play/leaderboards", cookies: { hub_sid: host } });
    expect(hub.body).toContain(winner);
    const again = await post(host, `/api/play/uno/run/${id}/results`, { champion: winner, results: [] });
    expect(again.statusCode).toBe(409);
    const liar = winner === "Host" ? "Maya" : "Host";
    const swapped = await post(host, `/api/play/uno/run/${id}/results`, { champion: liar, results: [] });
    expect(swapped.statusCode).toBe(409);
  });
});

describe("UNO privacy, cleanup, and tournaments", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];

  beforeEach(async () => {
    resetPlatform();
    ({ app } = await buildApp(fakeBot, new ProcessManager()));
  });
  afterEach(async () => {
    await app.close();
  });

  async function login(id: string, next = "/play/uno") {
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

  function leaks(value: unknown, seed: number): boolean {
    if (value === seed) return true;
    if (typeof value === "string") return value.includes(`seed=${seed}`) || value.split(/\D+/).includes(String(seed));
    if (Array.isArray(value)) return value.some((item) => leaks(item, seed));
    if (value && typeof value === "object") {
      return Object.entries(value as Record<string, unknown>).some(([key, item]) => key === "seed" || leaks(item, seed));
    }
    return false;
  }

  it("never sends the deal seed, hides private hands, and keeps the run link to members", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const outsider = await login("1003", "/play");
    const room = await post(host, "/api/play/uno/rooms", { kind: "private", seats: 2, fillBots: false });
    const code = (room.json() as { room: { code: string } }).room.code;
    await post(maya, "/api/play/uno/rooms/join", { code });
    const started = await post(host, `/api/play/uno/rooms/${code}/start`, {});
    const match = started.json() as { id: string; seed?: number };
    expect(match.seed).toBeUndefined();
    const seed = (db.prepare(`SELECT seed FROM play_events WHERE id = ?`).get(match.id) as { seed: number }).seed;
    expect(leaks(match, seed)).toBe(false);

    const urls = [
      `/api/play/uno/run/${match.id}`,
      `/api/play/uno/match/${match.id}`,
      "/api/play/uno/lobby",
      "/api/play/uno/hub",
      "/api/play/uno/admin/history",
      "/api/play/uno/admin/history.csv",
    ];
    for (const url of urls) {
      const res = await app.inject({ method: "GET", url, cookies: { hub_sid: host } });
      const body = res.headers["content-type"]?.includes("json") ? res.json() : res.body;
      expect(leaks(body, seed), url).toBe(false);
    }

    const hostView = await app.inject({ method: "GET", url: `/api/play/uno/match/${match.id}`, cookies: { hub_sid: host } });
    const mayaView = await app.inject({ method: "GET", url: `/api/play/uno/match/${match.id}`, cookies: { hub_sid: maya } });
    const watching = await app.inject({ method: "GET", url: `/api/play/uno/match/${match.id}`, cookies: { hub_sid: outsider } });
    const asHost = hostView.json() as ClientGameState;
    const asMaya = mayaView.json() as ClientGameState;
    const outsiderBody = JSON.stringify(watching.json());
    expect((watching.json() as ClientGameState).you).toBeNull();
    expect(outsiderBody).not.toContain('"hand"');
    for (const card of [...(asHost.you?.hand ?? []), ...(asMaya.you?.hand ?? [])]) expect(outsiderBody).not.toContain(card.id);

    const hostHub = await app.inject({ method: "GET", url: "/api/play/hub", cookies: { hub_sid: host } });
    const outHub = await app.inject({ method: "GET", url: "/api/play/hub", cookies: { hub_sid: outsider } });
    const hostLive = (hostHub.json() as { live: { href: string }[] }).live.map((item) => item.href);
    const outLive = (outHub.json() as { live: { href: string }[] }).live.map((item) => item.href);
    expect(hostLive.some((href) => href.includes(`/run/${match.id}`))).toBe(true);
    expect(outLive.some((href) => href.includes(`/run/${match.id}`) || href.includes(match.id))).toBe(false);
  });

  it("evicts a finished table and cancels an abandoned one without a winner", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const room = await post(host, "/api/play/uno/rooms", { kind: "private", seats: 2, fillBots: false });
    const code = (room.json() as { room: { code: string } }).room.code;
    await post(maya, "/api/play/uno/rooms/join", { code });
    const started = await post(host, `/api/play/uno/rooms/${code}/start`, {});
    const id = (started.json() as { id: string }).id;
    await post(host, "/api/play/uno/dev/limits", { finishedGraceMs: 0, idleMs: 10 * 60_000 });
    const played = await post(host, "/api/play/uno/dev/playout", { id });
    expect((played.json() as { winnerId: string | null }).winnerId).toBeTruthy();
    await post(host, "/api/play/uno/dev/sweep", {});
    const gone = await app.inject({ method: "GET", url: `/api/play/uno/match/${id}`, cookies: { hub_sid: host } });
    expect(gone.statusCode).toBe(404);
    const finished = db.prepare(`SELECT status, champion FROM play_events WHERE id = ?`).get(id) as { status: string; champion: string | null };
    expect(finished.status).toBe("finished");
    expect(finished.champion).toBeTruthy();

    const again = await post(host, "/api/play/uno/rooms", { kind: "private", seats: 2, fillBots: false });
    const code2 = (again.json() as { room: { code: string } }).room.code;
    await post(maya, "/api/play/uno/rooms/join", { code: code2 });
    const second = await post(host, `/api/play/uno/rooms/${code2}/start`, {});
    const idleId = (second.json() as { id: string }).id;
    await post(host, "/api/play/uno/dev/limits", { idleMs: 0 });
    await post(host, "/api/play/uno/dev/sweep", {});
    const dropped = await app.inject({ method: "GET", url: `/api/play/uno/match/${idleId}`, cookies: { hub_sid: host } });
    expect(dropped.statusCode).toBe(404);
    const cancelled = db.prepare(`SELECT status, champion FROM play_events WHERE id = ?`).get(idleId) as { status: string; champion: string | null };
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.champion).toBeNull();
  });

  it("seats a tournament bracket and lets a spectator watch without hands", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const outsider = await login("1003", "/play");
    const created = await post(host, "/api/play/uno/tournaments", { name: "Friday Night", tableSize: 2, advance: 1, prize: "Pink crown" });
    expect(created.statusCode).toBe(200);
    const tid = (created.json() as { id: string }).id;
    expect((await post(maya, `/api/play/uno/tournaments/${tid}/join`, {})).statusCode).toBe(200);
    expect((await post(host, `/api/play/uno/tournaments/${tid}/join`, {})).statusCode).toBe(200);
    const started = await post(host, `/api/play/uno/tournaments/${tid}/start`, {});
    expect(started.statusCode).toBe(200);
    const bracket = started.json() as { rounds: { tables: { runId: string; players: { name: string }[] }[] }[] };
    const table = bracket.rounds[0]?.tables[0];
    expect(table?.players.map((player) => player.name).sort()).toEqual(["Host", "Maya"]);
    const page = await app.inject({ method: "GET", url: `/play/uno/bracket/${tid}`, cookies: { hub_sid: host } });
    expect(page.body).toContain("Friday Night");
    expect(page.body).toContain("Watch");
    expect(page.body).toContain("Pink crown");
    const watch = await app.inject({ method: "GET", url: `/play/uno/watch/${table?.runId}`, cookies: { hub_sid: outsider } });
    expect(watch.body).toContain("jflo-uno.css");
    expect(watch.body).toContain("mountTable");
    const view = await app.inject({ method: "GET", url: `/api/play/uno/match/${table?.runId}`, cookies: { hub_sid: outsider } });
    expect((view.json() as ClientGameState).you).toBeNull();
    const seated = await app.inject({ method: "GET", url: `/api/play/uno/match/${table?.runId}`, cookies: { hub_sid: host } });
    for (const card of (seated.json() as ClientGameState).you?.hand ?? []) expect(JSON.stringify(view.json())).not.toContain(card.id);
    const chat = await post(outsider, `/api/play/uno/tables/${table?.runId}/chat`, { text: "nice table" });
    expect(chat.statusCode).toBe(200);
    const prize = await post(host, `/api/play/uno/tournaments/${tid}/prize`, { status: "DELIVERED" });
    expect((prize.json() as { prizeStatus: string }).prizeStatus).toBe("DELIVERED");
  });

  it("lets the host forfeit one seat without blocking that person", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const room = await post(host, "/api/play/uno/rooms", { kind: "private", seats: 2, fillBots: false });
    const code = (room.json() as { room: { code: string } }).room.code;
    await post(maya, "/api/play/uno/rooms/join", { code });
    const started = await post(host, `/api/play/uno/rooms/${code}/start`, {});
    const id = (started.json() as { id: string }).id;
    expect((await post(maya, `/api/play/uno/tables/${id}/kick`, { playerId: "1001" })).statusCode).toBe(403);
    const kicked = await post(host, `/api/play/uno/tables/${id}/kick`, { playerId: "1002" });
    expect(kicked.statusCode).toBe(200);
    const refused = await post(maya, `/api/play/uno/match/${id}`, { action: "draw" });
    expect(refused.statusCode).toBe(403);
    expect((refused.json() as { error: string }).error).toBe("forfeited");
    const again = await post(maya, "/api/play/uno/rooms", { kind: "private", seats: 2, fillBots: false });
    expect(again.statusCode).toBe(200);
  });

  it("opens the next recurring tournament and runs a dev-only stress table", async () => {
    const host = await login("1001");
    const saved = await post(host, "/api/play/uno/series", { name: "Friday Night UNO", weekdays: "0,1,2,3,4,5,6", startTime: "20:00", timeZone: "America/New_York" });
    expect(saved.statusCode).toBe(200);
    const opened = (saved.json() as { opened: { name: string }[] }).opened;
    expect(opened[0]?.name).toContain("Friday Night UNO");
    const listed = await app.inject({ method: "GET", url: "/api/play/uno/tournaments", cookies: { hub_sid: host } });
    expect(JSON.stringify(listed.json())).toContain("Friday Night UNO");
    const stress = await post(host, "/api/play/uno/dev/simulate", { count: 4 });
    expect(stress.statusCode).toBe(200);
    expect((stress.json() as { champion: string; players: number }).players).toBe(4);
    expect((stress.json() as { champion: string }).champion).toMatch(/^Sim /);
    const quiet = await app.inject({ method: "GET", url: "/api/play/uno/tables/missing/chat" });
    expect(quiet.statusCode).toBe(401);
    const burst = [];
    for (let i = 0; i < 9; i++) burst.push(await post(host, "/api/play/uno/tables/missing/chat", { text: `hi ${i}` }));
    expect(burst[8]?.statusCode).toBe(429);
    expect((await post(host, "/api/play/uno/tables/missing/react", { emoji: "🔥" })).statusCode).toBe(200);
    expect((await post(host, "/api/play/uno/tables/missing/react", { emoji: "🔥" })).statusCode).toBe(429);
    const badges = await app.inject({ method: "GET", url: "/api/play/uno/badges?ids=1001", cookies: { hub_sid: host } });
    expect(JSON.stringify(badges.json())).toContain("MOD");
    expect(JSON.stringify(badges.json())).not.toContain("sim-");
  });

  it("scores a tournament once, seats at most ten, and frees a short series week", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const refused = await post(host, "/api/play/uno/tournaments", { name: "Stuck", tableSize: 2, advance: 2 });
    expect(refused.statusCode).toBe(400);
    expect((refused.json() as { error: string }).error).toBe("advance_too_high");

    const cup = await post(host, "/api/play/uno/tournaments", { name: "Cup", tableSize: 2, advance: 1 });
    const cupId = (cup.json() as { id: string }).id;
    await post(host, `/api/play/uno/tournaments/${cupId}/join`, {});
    await post(maya, `/api/play/uno/tournaments/${cupId}/join`, {});
    const started = await post(host, `/api/play/uno/tournaments/${cupId}/start`, {});
    expect(started.statusCode).toBe(200);
    expect((await post(host, `/api/play/uno/tournaments/${cupId}/start`, {})).statusCode).toBe(409);
    const runId = (started.json() as { rounds: { tables: { runId: string }[] }[] }).rounds[0]?.tables[0]?.runId;
    await post(host, "/api/play/uno/dev/playout", { id: runId });
    const official = db.prepare(`SELECT champion FROM play_events WHERE game_id = 'uno' AND status = 'finished' AND casual = 0`).all() as { champion: string | null }[];
    expect(official).toHaveLength(1);
    expect(official[0]?.champion).toBeTruthy();

    const wide = await post(host, "/api/play/uno/tournaments", { name: "Wide", tableSize: 10, advance: 1 });
    const wideId = (wide.json() as { id: string }).id;
    for (let i = 0; i < 11; i++) {
      const token = await login(String(3000 + i));
      expect((await post(token, `/api/play/uno/tournaments/${wideId}/join`, {})).statusCode).toBe(200);
    }
    const seated = await post(host, `/api/play/uno/tournaments/${wideId}/start`, {});
    expect(seated.statusCode).toBe(200);
    const tables = (seated.json() as { rounds: { tables: { players: unknown[]; runId: string | null; status: string }[] }[] }).rounds[0]?.tables ?? [];
    expect(tables.length).toBeGreaterThan(1);
    expect(tables.every((table) => table.players.length >= 2 && table.players.length <= 10 && table.runId && table.status === "ACTIVE")).toBe(true);

    const field = await post(host, "/api/play/uno/tournaments", { name: "Split", tableSize: 2, advance: 1 });
    const fieldId = (field.json() as { id: string }).id;
    for (const token of [host, maya, await login("1003"), await login("1004")]) {
      await post(token, `/api/play/uno/tournaments/${fieldId}/join`, {});
    }
    const split = await post(host, `/api/play/uno/tournaments/${fieldId}/start`, {});
    const pair = (split.json() as { rounds: { tables: { runId: string }[] }[] }).rounds[0]?.tables ?? [];
    expect(pair).toHaveLength(2);
    await post(host, "/api/play/uno/dev/abandon", { id: pair[0]?.runId });
    await post(host, "/api/play/uno/dev/playout", { id: pair[1]?.runId });
    const bracket = await app.inject({ method: "GET", url: `/api/play/uno/tournaments/${fieldId}`, cookies: { hub_sid: host } });
    const body = bracket.json() as { tournament: { status: string; championName: string | null }; rounds: { tables: { status: string }[] }[] };
    expect(body.rounds[0]?.tables.some((table) => table.status === "CANCELLED")).toBe(true);
    expect(body.tournament.status).toBe("COMPLETED");
    expect(body.tournament.championName).toBeTruthy();
    expect((db.prepare(`SELECT COUNT(*) AS n FROM play_events WHERE game_id = 'uno' AND status = 'finished' AND casual = 0`).get() as { n: number }).n).toBe(2);

    const clock = await post(host, "/api/play/uno/series", { name: "Weekly", weekdays: "0,1,2,3,4,5,6", startTime: "20:00", timeZone: "UTC" });
    const seriesId = (clock.json() as { id: string; opened: { id: string; at: number }[] }).id;
    const first = (clock.json() as { opened: { id: string; at: number }[] }).opened[0];
    db.prepare(`UPDATE uno_tournaments SET scheduled_start_at = ? WHERE id = ?`).run(Date.now() - 60_000, first?.id ?? "");
    await post(host, "/api/play/uno/series/tick", {});
    const weeks = db.prepare(`SELECT status, scheduled_start_at FROM uno_tournaments WHERE series_id = ? ORDER BY scheduled_start_at`).all(seriesId) as { status: string; scheduled_start_at: number }[];
    expect(weeks.some((week) => week.status === "CANCELED")).toBe(true);
    expect(weeks.some((week) => week.status === "REGISTRATION")).toBe(true);
    expect(weeks.find((week) => week.status === "REGISTRATION")!.scheduled_start_at).toBeGreaterThan(weeks.find((week) => week.status === "CANCELED")!.scheduled_start_at);
  });

  it("freezes a paused table and lets the clock run again when play resumes", async () => {
    const host = await login("1001");
    const maya = await login("1002");
    const cup = await post(host, "/api/play/uno/tournaments", { name: "Paused Cup", tableSize: 2, advance: 1 });
    const cupId = (cup.json() as { id: string }).id;
    await post(host, `/api/play/uno/tournaments/${cupId}/join`, {});
    await post(maya, `/api/play/uno/tournaments/${cupId}/join`, {});
    const started = await post(host, `/api/play/uno/tournaments/${cupId}/start`, {});
    const runId = (started.json() as { rounds: { tables: { runId: string }[] }[] }).rounds[0]?.tables[0]?.runId;
    const before = await app.inject({ method: "GET", url: `/api/play/uno/match/${runId}`, cookies: { hub_sid: host } });
    const turn = (before.json() as { turnIndex: number; phase: string }).turnIndex;
    expect((await post(host, `/api/play/uno/tournaments/${cupId}/pause`, {})).statusCode).toBe(200);
    await post(host, "/api/play/uno/dev/expire", { id: runId });
    await post(host, "/api/play/uno/dev/limits", { idleMs: 0 });
    await post(host, "/api/play/uno/dev/tick", { id: runId });
    await post(host, "/api/play/uno/dev/sweep", {});
    const frozen = await app.inject({ method: "GET", url: `/api/play/uno/match/${runId}`, cookies: { hub_sid: host } });
    expect(frozen.statusCode).toBe(200);
    expect(frozen.json()).toMatchObject({ phase: "PLAYING", turnIndex: turn });
    await post(host, "/api/play/uno/dev/limits", { idleMs: 10 * 60_000 });
    expect((await post(host, `/api/play/uno/tournaments/${cupId}/pause`, { paused: false })).statusCode).toBe(200);
    await post(host, "/api/play/uno/dev/tick", { id: runId });
    const resumed = await app.inject({ method: "GET", url: `/api/play/uno/match/${runId}`, cookies: { hub_sid: host } });
    const after = resumed.json() as { phase: string; turnIndex: number };
    expect(after.phase === "FINISHED" || after.turnIndex !== turn).toBe(true);
  });
});

describe("UNO helpers", () => {
  it("offers a same-number drop the way the table does", () => {
    const hand = [
      { id: "a", color: "RED", value: "5" },
      { id: "b", color: "BLUE", value: "5" },
      { id: "c", color: "GREEN", value: "9" },
    ];
    expect(sameNumberMates(hand, hand[0]!, false).map((card) => card.id)).toEqual(["b"]);
    expect(sameNumberMates(hand, { id: "w", color: null, value: "WILD" }, false)).toEqual([]);
    const wide = planGroups(Array.from({ length: 11 }, (_, index) => index), 10);
    expect("groups" in wide).toBe(true);
    if ("groups" in wide) {
      expect(wide.groups.flat()).toHaveLength(11);
      expect(wide.groups.every((group) => group.length >= 2 && group.length <= 10)).toBe(true);
    }
    const odd = planGroups(Array.from({ length: 11 }, (_, index) => index), 2);
    expect("groups" in odd).toBe(true);
    if ("groups" in odd) {
      expect(odd.groups.flat()).toHaveLength(11);
      expect(odd.groups.every((group) => group.length >= 2 && group.length <= 10)).toBe(true);
    }
    expect("error" in planGroups([1], 2)).toBe(true);
    const at = nextOccurrence({ weekdays: "0,1,2,3,4,5,6", startTime: "00:00", timeZone: "UTC" }, new Date("2026-06-01T12:00:00Z"));
    expect(at?.toISOString()).toBe("2026-06-02T00:00:00.000Z");
    expect(simulateCrowd(4).players).toBe(4);
  });
});

function clientAsState(view: ClientGameState) {
  return {
    pendingDraw: view.pendingDraw,
    pendingDrawType: view.pendingDrawType,
    currentColor: view.currentColor,
    discardPile: view.topCard ? [view.topCard] : [],
    phase: view.phase,
    hasDrawnThisTurn: view.hasDrawnThisTurn,
    drawnCardId: view.you?.drawnCardId,
  } as Parameters<typeof isPlayable>[1];
}
