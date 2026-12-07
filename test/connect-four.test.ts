import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/app.ts";
import type { Bot } from "../src/server/bot.ts";
import { sessionFromCookieHeader } from "../src/server/auth.ts";
import { allowMessage, resetMessageRates } from "../src/server/multiplayer/rate.ts";
import { resetPlatform } from "../src/server/platform/reset.ts";
import { ProcessManager } from "../src/server/processes.ts";
import { CELLS, ConnectFourMatch, decideDrop, dropDisc, emptyBoard, findWinner, isBoardFull } from "../games/connect-four/rules.ts";
import { matchMaker } from "colyseus";
import { openTable, rematchTable, settleTable } from "../games/connect-four/table.ts";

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

describe("connect four rules", () => {
  it("drops to the lowest empty cell and rejects a bad or full column", () => {
    const first = dropDisc(emptyBoard(), 3, 1);
    expect("row" in first && first.row).toBe(0);
    expect("cells" in first && first.cells[3]).toBe(1);
    let cells = "cells" in first ? first.cells : emptyBoard();
    for (let i = 0; i < 5; i++) {
      const next = dropDisc(cells, 3, i % 2 === 0 ? 2 : 1);
      expect("row" in next).toBe(true);
      if ("cells" in next) cells = next.cells;
    }
    expect(dropDisc(cells, 3, 1)).toEqual({ error: "full" });
    expect(dropDisc(cells, -1, 1)).toEqual({ error: "column" });
    expect(dropDisc(cells, 1.5, 1)).toEqual({ error: "column" });
  });

  it("detects horizontal, vertical, and both diagonals, and ignores three in a row", () => {
    const horizontal = emptyBoard();
    for (let col = 0; col < 4; col++) horizontal[col] = 1;
    expect(findWinner(horizontal)).toBe(1);
    horizontal[3] = 0;
    expect(findWinner(horizontal)).toBe(0);

    const vertical = emptyBoard();
    for (let row = 0; row < 4; row++) vertical[row * 7 + 6] = 2;
    expect(findWinner(vertical)).toBe(2);

    const up = emptyBoard();
    for (let step = 0; step < 4; step++) up[(step * 7) + step] = 1;
    expect(findWinner(up)).toBe(1);

    const down = emptyBoard();
    for (let step = 0; step < 4; step++) down[((3 - step) * 7) + step] = 2;
    expect(findWinner(down)).toBe(2);
  });

  it("plays a horizontal win, then refuses another disc", () => {
    const match = new ConnectFourMatch();
    const moves = [0, 0, 1, 1, 2, 2, 3];
    let last: { ok: boolean; over?: boolean } = { ok: false };
    for (const col of moves) {
      const seat = match.turn;
      last = match.drop(seat, col);
      expect(last.ok).toBe(true);
    }
    expect(match.phase).toBe("won");
    expect(match.winner).toBe(1);
    expect(match.drop(2, 4)).toEqual({ ok: false, error: "over" });
  });

  it("rejects the wrong seat, a spectator, and a non-integer column", () => {
    const match = new ConnectFourMatch();
    expect(decideDrop(match, "seat2", 0)).toEqual({ ok: false, error: "turn" });
    expect(decideDrop(match, "spectator", 0)).toEqual({ ok: false, error: "spectator" });
    expect(decideDrop(match, "seat1", 1.2)).toEqual({ ok: false, error: "column" });
    expect(decideDrop(match, "seat1", "0")).toEqual({ ok: false, error: "column" });
    expect(decideDrop(match, "seat1", 0).ok).toBe(true);
    expect(match.voteRematch(1)).toEqual({ ok: false, error: "playing" });
  });

  it("treats a full board with no line as a draw and a full winning board as a win", () => {
    const filled = emptyBoard();
    for (let i = 0; i < CELLS; i++) filled[i] = 1;
    expect(isBoardFull(filled)).toBe(true);
    expect(findWinner(filled)).toBe(1);
    const open = emptyBoard();
    open[0] = 1;
    open[1] = 1;
    open[2] = 1;
    expect(isBoardFull(open)).toBe(false);
    expect(findWinner(open)).toBe(0);

    const match = new ConnectFourMatch();
    const columns = [0, 6, 5, 2, 1, 3, 6, 1, 0, 3, 5, 6, 1, 5, 0, 2, 2, 1, 2, 2, 6, 3, 3, 0, 1, 0, 0, 4, 2, 6, 4, 1, 6, 3, 3, 5, 5, 5, 4, 4, 4, 4];
    for (const col of columns) {
      const seat = match.turn;
      const result = match.drop(seat, col);
      expect(result.ok).toBe(true);
    }
    expect(match.phase).toBe("draw");
    expect(match.winner).toBe(0);
    expect(isBoardFull(match.cells)).toBe(true);
    expect(findWinner(match.cells)).toBe(0);
  });
});

describe("connect four room auth and the hub result", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];

  beforeEach(async () => {
    resetMessageRates();
    resetPlatform();
    ({ app } = await buildApp(fakeBot, new ProcessManager()));
  });
  afterEach(async () => {
    await Promise.all(matchMaker.disconnectAll());
    await app.close();
  });

  async function login(id: string) {
    const res = await app.inject({ method: "GET", url: `/auth/dev?id=${id}&next=/play/connect-four` });
    const token = cookieJar(res).hub_sid ?? "";
    return { token, cookie: `hub_sid=${token}` };
  }

  async function csrf(token: string) {
    const res = await app.inject({ method: "GET", url: "/api/play/csrf", cookies: { hub_sid: token } });
    return (res.json() as { csrf: string }).csrf;
  }

  async function post(token: string, url: string, body: Record<string, unknown> = {}) {
    return app.inject({
      method: "POST",
      url,
      cookies: { hub_sid: token },
      headers: { "x-csrf-token": await csrf(token) },
      payload: body,
    });
  }

  it("rejects a missing or unknown session and accepts the hub cookie", async () => {
    expect(sessionFromCookieHeader(undefined)).toBeNull();
    expect(sessionFromCookieHeader("hub_sid=not-a-session")).toBeNull();
    const host = await login("1001");
    const session = sessionFromCookieHeader(host.cookie);
    expect(session?.discordId).toBe("1001");
    const anon = await app.inject({
      method: "POST",
      url: "/play/realtime/matchmake/joinOrCreate/connect_four",
      payload: { code: "DUCK-TEST" },
    });
    expect(anon.statusCode).toBe(401);
    expect(allowMessage("burst", 2, 1_000)).toBe(true);
    expect(allowMessage("burst", 2, 1_000)).toBe(true);
    expect(allowMessage("burst", 2, 1_000)).toBe(false);
  });

  it("hides the beta table from players and shows it to staff", async () => {
    const player = await login("1002");
    const hidden = await app.inject({ method: "GET", url: "/api/play/hub", cookies: { hub_sid: player.token } });
    const hiddenBody = hidden.json() as { games: { id: string }[] };
    expect(hiddenBody.games.map((game) => game.id)).toEqual(["duck-race"]);
    const staff = await login("1001");
    const shown = await app.inject({ method: "GET", url: "/api/play/hub", cookies: { hub_sid: staff.token } });
    const shownBody = shown.json() as { games: { id: string }[] };
    expect(shownBody.games.map((game) => game.id)).toContain("connect-four");
    const page = await app.inject({ method: "GET", url: "/play/connect-four", cookies: { hub_sid: player.token } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Connect");
  });

  it("records a server-side win on the leaderboard and a draw without a champion", async () => {
    const host = await login("1001");
    const guest = await login("1002");
    const opened = await post(host.token, "/api/play/connect-four/rooms", { kind: "private", seats: 2, botCount: 0, fillBots: false });
    expect(opened.statusCode).toBe(200);
    const code = (opened.json() as { room: { code: string } }).room.code;
    expect((await post(guest.token, "/api/play/connect-four/rooms/join", { code })).statusCode).toBe(200);
    const outsider = await login("1003");
    const denied = await post(outsider.token, `/api/play/connect-four/table/${code}/start`);
    expect(denied.statusCode).toBe(403);
    const started = await post(host.token, `/api/play/connect-four/table/${code}/start`);
    expect(started.statusCode).toBe(200);
    const run = started.json() as { id: string; names: string[] };
    expect(run.names).toHaveLength(2);

    const early = await app.inject({
      method: "POST",
      url: "/play/realtime/matchmake/joinOrCreate/connect_four",
      headers: { cookie: host.cookie },
      payload: { code: "NOPE" },
    });
    expect(early.statusCode).toBeGreaterThanOrEqual(400);

    const reserved = await app.inject({
      method: "POST",
      url: "/play/realtime/matchmake/joinOrCreate/connect_four",
      headers: { cookie: guest.cookie },
      payload: { code },
    });
    expect(reserved.statusCode).toBe(200);
    const seat = reserved.json() as { sessionId?: string; name?: string; room?: { name?: string } };
    expect(seat.sessionId).toEqual(expect.any(String));
    expect(seat.room?.name ?? seat.name).toBe("connect_four");

    const watcher = await app.inject({
      method: "POST",
      url: "/play/realtime/matchmake/joinOrCreate/connect_four",
      headers: { cookie: outsider.cookie },
      payload: { code },
    });
    expect(watcher.statusCode).toBe(200);

    const match = new ConnectFourMatch();
    for (const col of [0, 0, 1, 1, 2, 2, 3]) expect(match.drop(match.turn, col).ok).toBe(true);
    expect(match.winner).toBe(1);
    const recorded = settleTable(run.id, { id: "1001", name: run.names[0] ?? "" }, [{ winner: run.names[0] }], { id: "1001", name: "Host", role: "owner" });
    expect(recorded).toMatchObject({ ok: true });
    const board = await app.inject({ method: "GET", url: "/api/play/connect-four/leaderboard", cookies: { hub_sid: host.token } });
    const leaders = (board.json() as { leaders: { id: string; wins: number; races: number }[] }).leaders;
    expect(leaders.find((row) => row.id === "1001")).toMatchObject({ wins: 1, races: 1 });
    expect(leaders.find((row) => row.id === "1002")?.wins).toBe(0);

    const again = await post(host.token, `/api/play/connect-four/table/${code}/start`);
    const second = again.json() as { id: string; already?: boolean };
    expect(second.already).toBe(true);
    const next = rematchTable(code, { id: "1001", name: "Host", role: "owner" });
    expect(next).toMatchObject({ code });
    if (!("id" in next)) throw new Error("rematch");
    const draw = settleTable(next.id, null, [{ winner: "" }], { id: "1001", name: "Host", role: "owner" });
    expect(draw).toMatchObject({ ok: true, draw: true });
    const after = await app.inject({ method: "GET", url: "/api/play/connect-four/leaderboard", cookies: { hub_sid: host.token } });
    const rows = (after.json() as { leaders: { id: string; wins: number }[] }).leaders;
    expect(rows.find((row) => row.id === "1001")?.wins).toBe(1);
    expect(rows.find((row) => row.id === "1002")?.wins).toBe(0);
  });

  it("does not let the host open a table alone", async () => {
    const host = await login("1001");
    const opened = await post(host.token, "/api/play/connect-four/rooms", { kind: "private", seats: 2, botCount: 0, fillBots: false });
    const code = (opened.json() as { room: { code: string } }).room.code;
    const user = { discordId: "1001", username: "host", globalName: "Host", avatar: null, displayName: "Host", verified: true, accountCreatedAt: null, updatedAt: Date.now() };
    expect(openTable(code, user)).toMatchObject({ error: "need_two", status: 400 });
  });
});
