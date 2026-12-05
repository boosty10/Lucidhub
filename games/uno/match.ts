// Server-side tables. The rules live in logic/. The deal seed stays here: sending it
// would let any client rebuild every hand. Finished tables are dropped after a short
// grace period. A table nobody is playing is cancelled, not scored as a win.

import { endRoomRun } from "../../src/server/platform/features.ts";
import { broadcast, dropLiveRun, recordResults } from "../../src/server/platform/lobby.ts";
import { cancelPlayEvent } from "../../src/server/platform/store.ts";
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
import { isWild, turnTimeoutOf, type Card, type CardColor, type ClientGameState, type GameState, type PlayerState } from "./logic/types.ts";

const GAME_ID = "uno";
const COLORS = new Set<CardColor>(["RED", "YELLOW", "GREEN", "BLUE"]);

const DEFAULT_LIMITS = { finishedGraceMs: 60_000, idleMs: 10 * 60_000 };

export const matchLimits = { ...DEFAULT_LIMITS };

export interface Seat {
  id: string;
  name: string;
  bot: boolean;
  /** This table only. The person can still join other games. */
  forfeit?: boolean;
}

interface Table {
  id: string;
  seed: number;
  title: string;
  roster: Seat[];
  /** Private and practice rooms. Outsiders only see the public table. */
  restricted: boolean;
  paused?: boolean;
  pausedAt?: number;
  state: GameState;
  recorded: boolean;
  abandoned: boolean;
  botNotBefore: number;
  lastHumanAt: number;
  evictAt?: number;
}

const tables = new Map<string, Table>();
const timers = new Map<string, NodeJS.Timeout>();
const evictTimers = new Map<string, NodeJS.Timeout>();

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

/** Deals with the hub seed. The seed is not returned to clients. Later draws use Math.random. */
export function dealGame(
  tableId: string,
  players: { userId: string; username: string }[],
  seed: number,
  turnTimeoutMs: number,
  advanceCount = 1,
): GameState {
  const random = Math.random;
  Math.random = mulberry32(seed);
  try {
    return createGame(tableId, players, { turnTimeoutMs, advanceCount });
  } finally {
    Math.random = random;
  }
}

type FinishHook = (runId: string, winnerId: string, advancers: string[]) => void;
let finishHook: FinishHook = () => {};
let abandonHook: (runId: string) => void = () => {};
export function onMatchFinished(fn: FinishHook) {
  finishHook = fn;
}
export function onMatchAbandoned(fn: (runId: string) => void) {
  abandonHook = fn;
}

export function setTablePaused(runId: string, paused: boolean) {
  const table = tables.get(runId);
  if (!table) return;
  if (paused) {
    if (table.paused) return;
    table.paused = true;
    table.pausedAt = Date.now();
    return;
  }
  if (!table.paused) return;
  const held = table.pausedAt ? Date.now() - table.pausedAt : 0;
  table.paused = false;
  table.pausedAt = undefined;
  table.state.turnStartedAt += held;
  table.lastHumanAt += held;
  table.botNotBefore += held;
  if (table.evictAt != null) table.evictAt += held;
}

/** Staff or the room host only. The seat draws and passes until the table ends. */
export function forfeitSeat(runId: string, userId: string) {
  const table = tables.get(runId);
  const seat = table?.roster.find((item) => item.id === userId);
  if (!table || !seat || seat.bot) return false;
  seat.forfeit = true;
  const player = current(table.state);
  if (player?.userId === userId && table.state.phase === "PLAYING" && !table.paused) {
    timeoutAct(table.state);
    publish(table);
  }
  return true;
}

export function playOutMatch(runId: string) {
  const table = tables.get(runId);
  if (!table) return null;
  let guard = 0;
  while (table.state.phase === "PLAYING" && guard++ < 2000) {
    const phase = table.state.phase;
    const turn = table.state.turnIndex;
    const logs = table.state.log.length;
    actBot(table.state);
    if (table.state.phase === phase && table.state.turnIndex === turn && table.state.log.length === logs) break;
  }
  if (table.state.phase === "FINISHED") settle(table);
  return table.state.winnerUserId;
}

export function openMatch(input: {
  id: string;
  seed: number;
  title: string;
  roster: Seat[];
  turnTimeoutMs: number;
  restricted: boolean;
  advanceCount?: number;
}) {
  const state = dealGame(
    input.id,
    input.roster.map((seat) => ({ userId: seat.id, username: seat.name })),
    input.seed,
    input.turnTimeoutMs,
    input.advanceCount ?? 1,
  );
  const table: Table = {
    id: input.id,
    seed: input.seed,
    title: input.title,
    roster: input.roster,
    restricted: input.restricted,
    state,
    recorded: false,
    abandoned: false,
    botNotBefore: Date.now() + 700,
    lastHumanAt: Date.now(),
  };
  tables.set(input.id, table);
  arm(input.id);
  return table;
}

export function setMatchLimits(patch: Partial<typeof matchLimits>) {
  Object.assign(matchLimits, patch);
}

export function matchTimerCount() {
  return timers.size;
}

export function resetMatches() {
  for (const timer of timers.values()) clearInterval(timer);
  for (const timer of evictTimers.values()) clearTimeout(timer);
  timers.clear();
  evictTimers.clear();
  tables.clear();
  matchLimits.finishedGraceMs = DEFAULT_LIMITS.finishedGraceMs;
  matchLimits.idleMs = DEFAULT_LIMITS.idleMs;
}

/** Drops finished tables whose grace period has elapsed, and cancels idle ones. */
export function sweepMatches(at = Date.now()) {
  for (const table of [...tables.values()]) {
    if (table.paused) continue;
    if (table.state.phase === "PLAYING" && at - table.lastHumanAt >= matchLimits.idleMs) abandon(table);
    else if (table.evictAt != null && at >= table.evictAt) dropTable(table.id);
  }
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

function dropTable(id: string) {
  const timer = evictTimers.get(id);
  if (timer) clearTimeout(timer);
  evictTimers.delete(id);
  stop(id);
  tables.delete(id);
}

function scheduleEvict(id: string) {
  const table = tables.get(id);
  if (!table || evictTimers.has(id)) return;
  table.evictAt = Date.now() + matchLimits.finishedGraceMs;
  const timer = setTimeout(() => dropTable(id), Math.max(0, table.evictAt - Date.now()));
  timer.unref();
  evictTimers.set(id, timer);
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
  if (table.abandoned || table.state.phase !== "FINISHED" || !table.state.winnerUserId) return;
  if (!table.recorded) {
    const winner = table.roster.find((seat) => seat.id === table.state.winnerUserId);
    if (!winner) return;
    table.recorded = true;
    const results = (table.state.placed ?? []).map((seat) => ({ id: seat.userId, name: seat.username, place: seat.place }));
    const wrote = recordResults(GAME_ID, table.id, winner.name, results, { id: winner.id, name: winner.name, role: "player" });
    if ("error" in wrote) {
      table.recorded = false;
      return;
    }
    endRoomRun(table.id);
    finishHook(table.id, winner.id, table.state.advancers ?? [winner.id]);
  }
  stop(table.id);
  scheduleEvict(table.id);
}

function abandon(table: Table) {
  if (table.abandoned || table.recorded || table.state.phase === "FINISHED") return;
  table.abandoned = true;
  stop(table.id);
  const pending = evictTimers.get(table.id);
  if (pending) clearTimeout(pending);
  evictTimers.delete(table.id);
  cancelPlayEvent(table.id);
  endRoomRun(table.id);
  dropLiveRun(GAME_ID, table.id);
  const runId = table.id;
  tables.delete(table.id);
  abandonHook(runId);
  broadcast(GAME_ID, "uno", { runId, abandoned: true });
}

/** Drops a deal that failed to join a bracket. Not a result and not a forfeit. */
export function discardMatch(runId: string) {
  const table = tables.get(runId);
  if (table) {
    table.abandoned = true;
    stop(runId);
    const pending = evictTimers.get(runId);
    if (pending) clearTimeout(pending);
    evictTimers.delete(runId);
    tables.delete(runId);
  }
  cancelPlayEvent(runId);
  endRoomRun(runId);
  dropLiveRun(GAME_ID, runId);
}

export function abandonMatch(runId: string) {
  const table = tables.get(runId);
  if (table) abandon(table);
}

export function runMatchClock(runId: string) {
  tick(runId);
}

export function expireMatchClock(runId: string) {
  const table = tables.get(runId);
  if (!table) return false;
  table.state.turnStartedAt = 0;
  return true;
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
  if (!table) {
    stop(id);
    return;
  }
  if (table.paused) return;
  if (Date.now() - table.lastHumanAt >= matchLimits.idleMs && table.state.phase === "PLAYING") {
    abandon(table);
    return;
  }
  if (table.state.phase !== "PLAYING") {
    settle(table);
    stop(id);
    return;
  }
  const player = current(table.state);
  if (!player) return;
  const before = table.state.updatedAt;
  const seat = table.roster.find((item) => item.id === player.userId);
  if (seat?.forfeit) {
    timeoutAct(table.state);
    if (table.state.updatedAt !== before) publish(table);
    return;
  }
  if (player.userId.startsWith("bot-")) {
    if (Date.now() < table.botNotBefore) return;
    actBot(table.state);
    table.botNotBefore = Date.now() + 700;
  } else if (Date.now() >= table.state.turnStartedAt + turnTimeoutOf(table.state)) {
    timeoutAct(table.state);
  }
  if (table.state.updatedAt !== before) publish(table);
}

function seatedView(table: Table, viewerId: string | null) {
  const view = getClientState(table.state, viewerId);
  const winner = table.roster.find((seat) => seat.id === table.state.winnerUserId);
  return {
    ...view,
    title: table.title,
    winnerName: winner?.name ?? null,
    youAreSeated: table.roster.some((seat) => seat.id === viewerId),
    forfeits: table.roster.filter((seat) => seat.forfeit).map((seat) => seat.id),
  };
}

/** Counts, the discard, and whose turn it is. No hands and no deck order. */
function publicView(table: Table) {
  const view = getClientState(table.state, null);
  const winner = table.roster.find((seat) => seat.id === table.state.winnerUserId);
  const body: Omit<ClientGameState, "you" | "log" | "advancers" | "placed" | "arrived" | "waitingUntil" | "hasDrawnThisTurn"> & {
    you: null;
    winnerName: string | null;
    youAreSeated: false;
    title: string;
  } = {
    tableId: view.tableId,
    phase: view.phase,
    you: null,
    players: view.players,
    turnIndex: view.turnIndex,
    direction: view.direction,
    topCard: view.topCard,
    currentColor: view.currentColor,
    drawPileCount: view.drawPileCount,
    pendingDraw: view.pendingDraw,
    pendingDrawType: view.pendingDrawType,
    turnEndsAt: view.turnEndsAt,
    turnSeconds: view.turnSeconds,
    winnerUserId: view.winnerUserId,
    advanceCount: view.advanceCount,
    updatedAt: view.updatedAt,
    title: table.title,
    winnerName: winner?.name ?? null,
    youAreSeated: false,
  };
  return body;
}

export function matchView(runId: string, viewerId: string) {
  const table = tables.get(runId);
  if (!table) return null;
  const seated = table.roster.some((seat) => seat.id === viewerId);
  if (table.restricted && !seated) return publicView(table);
  const view = seatedView(table, seated ? viewerId : null);
  return { ...view, youAreSeated: seated };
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
  const seat = table.roster.find((item) => item.id === viewerId);
  if (!seat) return fail("not_seated", 403);
  if (seat.forfeit) return fail("forfeited", 403);
  if (table.paused) return fail("paused", 409);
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
  table.lastHumanAt = Date.now();
  publish(table);
  return matchView(runId, viewerId);
}
