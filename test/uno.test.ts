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
