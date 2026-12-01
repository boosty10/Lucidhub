// Skeleton hosted game. Copy this folder to games/<your-game>/ and follow docs/ADDING_A_GAME.md.
// It has no client of its own: the hub's shared lobby starts it, and the run page shows the seed.

import { randomBytes } from "node:crypto";
import type { GameModule, RunContext, RunContextBase } from "../../src/server/platform/types.ts";

const example: GameModule = {
  manifest: {
    id: "example",
    name: "Example Game",
    icon: "🎲",
    description: "A skeleton module. Copy this folder when you add the next game.",
    minPlayers: 2,
    maxPlayers: 16,
    skeleton: true,
    homeLabel: "Play",
    settings: [
      { key: "title", label: "Title", type: "text", default: "Example match", maxLength: 40 },
      { key: "rounds", label: "Rounds", type: "number", default: 3, min: 1, max: 20 },
    ],
  },
  onLobbyStart(_ctx: RunContextBase) {},
  seed(_ctx: RunContextBase) {
    return randomBytes(4).readUInt32BE(0);
  },
  createRun(ctx: RunContext) {
    return {
      id: randomBytes(6).toString("hex"),
      seed: ctx.seed,
      names: ctx.players.map((player) => player.raceName),
      players: ctx.players.map((player) => ({ id: player.id, name: player.raceName })),
      title: String(ctx.settings.title || "Example match"),
      startedAt: Date.now(),
      paused: false,
    };
  },
};

export default example;
