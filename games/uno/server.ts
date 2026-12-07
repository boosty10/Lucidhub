// UNO on Jflo Hub. Rules are the JFLO-UNO engine (see SOURCE.md). Rooms, login, and
// results are the hub's. A lobby start counts on the leaderboard; a room is casual,
// the same split Duck Race already uses.

import { randomBytes } from "node:crypto";
import type { GameModule, RunContext, RunContextBase, RunError } from "../../src/server/platform/types.ts";
import { confirmMatchResult, matchAction, matchView, openMatch, resetMatches, type Seat } from "./match.ts";
import { registerUnoRoutes, resetTournaments } from "./tournament.ts";

function turnLimit(settings: RunContextBase["settings"]) {
  const speed = String(settings.speed || "");
  if (speed === "fast") return 15;
  if (speed === "slow") return 45;
  const raw = Number(settings.turnSeconds);
  if (!Number.isFinite(raw) || raw <= 0) return 30;
  return Math.max(10, Math.min(120, raw));
}

function tooBig(count: number): RunError | undefined {
  if (count > 10) return { error: "too_many", status: 400 };
}

const uno: GameModule = {
  manifest: {
    id: "uno",
    name: "UNO",
    icon: "🃏",
    description: "Call UNO, stack a draw, and empty your hand. Rooms for friends, a lobby table for the leaderboard.",
    minPlayers: 2,
    maxPlayers: 10,
    roomPrefix: "UNO",
    concealSeed: true,
    homeLabel: "Play",
    settings: [
      { key: "title", label: "Title", type: "text", default: "JFLO UNO", maxLength: 40 },
      { key: "turnSeconds", label: "Turn timer", type: "number", default: 30, min: 10, max: 120, help: "Seconds before a quiet player draws and passes" },
    ],
  },
  pages: {
    home: "client/home.html",
    lobby: "client/lobby.html",
    run: "client/run.html",
  },
  clientEntry: "public/table.js",
  onLobbyStart(ctx) {
    return tooBig(ctx.players.length);
  },
  seed() {
    return randomBytes(4).readUInt32BE(0);
  },
  createRun(ctx: RunContext) {
    const overflow = tooBig(ctx.players.length);
    if (overflow) return overflow;
    const id = randomBytes(6).toString("hex");
    const roster: Seat[] = ctx.players.map((player) => ({ id: player.id, name: player.raceName, bot: Boolean(player.bot) }));
    const title = String(ctx.settings.title || "JFLO UNO");
    openMatch({
      id,
      seed: ctx.seed,
      title,
      roster,
      turnTimeoutMs: turnLimit(ctx.settings) * 1000,
      restricted: Boolean(ctx.roomCode),
      advanceCount: Math.max(1, Math.min(3, Number(ctx.settings.advance) || 1)),
    });
    return {
      id,
      seed: ctx.seed,
      names: roster.map((seat) => seat.name),
      players: roster.map((seat) => ({ id: seat.id, name: seat.name })),
      title,
      startedAt: Date.now(),
      paused: false,
    };
  },
  matchView,
  matchAction,
  confirmResults: confirmMatchResult,
  reset() {
    resetMatches();
    resetTournaments();
  },
  extraRoutes: registerUnoRoutes,
};

export default uno;
