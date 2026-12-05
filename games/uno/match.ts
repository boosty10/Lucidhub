// Server-side tables. The rules live in logic/; this file deals a seeded game, hides
// other players' hands, and writes the winner through the hub's existing results path.

import { broadcast, recordResults } from "../../src/server/platform/lobby.ts";
import type { RunError } from "../../src/server/platform/types.ts";
import {
  callUno,
  catchUno,
  createGame,
  drawCard,
  getClientState,
  isPlayable,
  passTurn,
  playCard,
  playCards,
} from "./logic/engine.ts";
import { isWild, turnTimeoutOf, type Card, type CardColor, type GameState, type PlayerState } from "./logic/types.ts";

const GAME_ID = "uno";
const COLORS = new Set<CardColor>(["RED", "YELLOW", "GREEN", "BLUE"]);

export interface Seat {
  id: string;
  name: string;
  bot: boolean;
}

interface Table {
  id: string;
  seed: number;
  title: string;
  roster: Seat[];
  state: GameState;
  recorded: boolean;
  botNotBefore: number;
}

const tables = new Map<string, Table>();
const timers = new Map<string, NodeJS.Timeout>();

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deals with the hub seed so the opening hands follow that number. Later draws use Math.random. */
export function dealGame(
  tableId: string,
  players: { userId: string; username: string }[],
  seed: number,
  turnTimeoutMs: number,
): GameState {
  const random = Math.random;
  Math.random = mulberry32(seed);
  try {
    return createGame(tableId, players, { turnTimeoutMs, advanceCount: 1 });
  } finally {
    Math.random = random;
  }
}

export function openMatch(input: { id: string; seed: number; title: string; roster: Seat[]; turnTimeoutMs: number }) {
  const state = dealGame(
    input.id,
    input.roster.map((seat) => ({ userId: seat.id, username: seat.name })),
    input.seed,
    input.turnTimeoutMs,
  );
  const table: Table = {
    id: input.id,
    seed: input.seed,
    title: input.title,
    roster: input.roster,
    state,
    recorded: false,
    botNotBefore: Date.now() + 700,
  };
  tables.set(input.id, table);
  arm(input.id);
  return table;
}

export function resetMatches() {
  for (const timer of timers.values()) clearInterval(timer);
  timers.clear();
  tables.clear();
}

function arm(id: string) {
  if (timers.has(id)) return;
  const timer = setInterval(() => tick(id), 400);
  timer.unref();
  timers.set(id, timer);
}

function stop(id: string) {
  const timer = timers.get(id);
  if (timer) clearInterval(timer);
  timers.delete(id);
}

function current(state: GameState): PlayerState | undefined {
  return state.players[state.turnIndex];
}

function publish(table: Table) {
  if (table.state.phase === "FINISHED") settle(table);
  else {
    const player = current(table.state);
    if (player?.userId.startsWith("bot-")) table.botNotBefore = Math.max(table.botNotBefore, Date.now() + 700);
  }
  broadcast(GAME_ID, "uno", { runId: table.id, updatedAt: table.state.updatedAt });
}

function settle(table: Table) {
  if (table.recorded || table.state.phase !== "FINISHED" || !table.state.winnerUserId) return;
  const winner = table.roster.find((seat) => seat.id === table.state.winnerUserId);
  if (!winner) return;
  table.recorded = true;
  stop(table.id);
  const results = (table.state.placed ?? []).map((seat) => ({ id: seat.userId, name: seat.username, place: seat.place }));
  const wrote = recordResults(GAME_ID, table.id, winner.name, results, { id: winner.id, name: winner.name, role: "player" });
  if ("error" in wrote) table.recorded = false;
}

function favoriteColor(player: PlayerState): CardColor {
  const counts: Record<CardColor, number> = { RED: 0, YELLOW: 0, GREEN: 0, BLUE: 0 };
  for (const card of player.hand) if (card.color) counts[card.color] += 1;
  const ranked = (Object.entries(counts) as [CardColor, number][]).sort((a, b) => b[1] - a[1]);
  return ranked[0]?.[0] ?? "RED";
}

function actBot(state: GameState) {
  const player = current(state);
  if (!player || state.phase !== "PLAYING") return;
  const playable = player.hand.filter((card) => isPlayable(card, state));
  const colored = playable.find((card) => !isWild(card));
  const choice = colored ?? playable[0];
  if (state.pendingDraw > 0) {
    if (choice) playChoice(state, player, choice);
    else drawCard(state, player.userId);
    return;
  }
  if (state.hasDrawnThisTurn) {
    const drawn = player.hand.find((card) => card.id === state.drawnCardId);
    if (drawn && isPlayable(drawn, state)) playChoice(state, player, drawn);
    else passTurn(state, player.userId);
    return;
  }
  if (choice) playChoice(state, player, choice);
  else {
    drawCard(state, player.userId);
    const still = current(state);
    if (still?.userId === player.userId && state.phase === "PLAYING" && state.drawnCardId) {
      const drawn = still.hand.find((card) => card.id === state.drawnCardId);
      if (drawn && isPlayable(drawn, state)) playChoice(state, still, drawn);
      else passTurn(state, player.userId);
    }
  }
}

function playChoice(state: GameState, player: PlayerState, card: Card) {
  const color = isWild(card) ? favoriteColor(player) : undefined;
  playCard(state, player.userId, card.id, color, player.hand.length === 2);
}

function timeoutAct(state: GameState) {
  const player = current(state);
  if (!player || state.phase !== "PLAYING") return;
  const id = player.userId;
  if (state.pendingDraw > 0 || !state.hasDrawnThisTurn) drawCard(state, id);
  const still = current(state);
  if (state.phase === "PLAYING" && still?.userId === id && state.hasDrawnThisTurn) passTurn(state, id);
}

function tick(id: string) {
  const table = tables.get(id);
  if (!table || table.state.phase !== "PLAYING") {
    if (table) settle(table);
    stop(id);
    return;
  }
  const player = current(table.state);
  if (!player) return;
  const before = table.state.updatedAt;
  if (player.userId.startsWith("bot-")) {
    if (Date.now() < table.botNotBefore) return;
    actBot(table.state);
    table.botNotBefore = Date.now() + 700;
  } else if (Date.now() >= table.state.turnStartedAt + turnTimeoutOf(table.state)) {
    timeoutAct(table.state);
  }
  if (table.state.updatedAt !== before) publish(table);
}

export function matchView(runId: string, viewerId: string) {
  const table = tables.get(runId);
  if (!table) return null;
  const view = getClientState(table.state, viewerId);
  const winner = table.roster.find((seat) => seat.id === table.state.winnerUserId);
  return {
    ...view,
    title: table.title,
    seed: table.seed,
    winnerName: winner?.name ?? null,
    youAreSeated: table.roster.some((seat) => seat.id === viewerId),
  };
}

export function confirmMatchResult(runId: string, champion: string): void | RunError {
  const table = tables.get(runId);
  if (!table) return { error: "no_match", status: 409 };
  if (table.state.phase !== "FINISHED" || !table.state.winnerUserId) return { error: "not_finished", status: 409 };
  const winner = table.roster.find((seat) => seat.id === table.state.winnerUserId);
  if (!winner || winner.name !== champion) return { error: "not_the_winner", status: 400 };
}

function fail(error: string, status: number): { error: string; status: number } {
  return { error, status };
}

export function matchAction(runId: string, viewerId: string, body: Record<string, unknown>) {
  const table = tables.get(runId);
  if (!table) return fail("no_match", 404);
  if (!table.roster.some((seat) => seat.id === viewerId)) return fail("not_seated", 403);
  if (table.state.phase !== "PLAYING") return fail("not_playing", 409);
  const action = String(body.action || "");
  let result;
  if (action === "draw") result = drawCard(table.state, viewerId);
  else if (action === "pass") result = passTurn(table.state, viewerId);
  else if (action === "uno") result = callUno(table.state, viewerId);
  else if (action === "catch") result = catchUno(table.state, viewerId, String(body.targetId || ""));
  else if (action === "play") {
    const ids = Array.isArray(body.cardIds) ? body.cardIds.map((id) => String(id)) : body.cardId ? [String(body.cardId)] : [];
    const rawColor = String(body.color || "");
    const color = COLORS.has(rawColor as CardColor) ? (rawColor as CardColor) : undefined;
    if (!ids.length) return fail("Pick a card to play.", 400);
    result = ids.length > 1
      ? playCards(table.state, viewerId, ids, color, Boolean(body.declareUno))
      : playCard(table.state, viewerId, ids[0]!, color, Boolean(body.declareUno));
  } else return fail("bad_action", 400);
  if (result.error) return fail(result.error, 400);
  publish(table);
  return matchView(runId, viewerId);
}
