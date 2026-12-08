// Connect Four, the first 3D table on the hub. Beta: staff see it on the hub,
// and anyone with the link can sit down. It is not on the public games grid.

import { randomBytes } from "node:crypto";
import type { GameModule, RunContext, RunContextBase } from "../../src/server/platform/types.ts";
import { registerGameRoom } from "../../src/server/multiplayer/registry.ts";
import { registerTableStart } from "../../src/server/multiplayer/tables.ts";
import { defineConnectFour } from "./room.ts";
import { CONNECT_FOUR, openTable } from "./table.ts";

const connectFour: GameModule = {
  manifest: {
    id: CONNECT_FOUR,
    name: "Connect Four",
    icon: "🔴",
    description: "Beta. A 3D table for two, plus spectators. Drop a disc, connect four.",
    minPlayers: 2,
    maxPlayers: 2,
    beta: true,
    serverResults: true,
    homeLabel: "Play",
    settings: [
      { key: "title", label: "Title", type: "text", default: "Connect Four", maxLength: 40 },
    ],
  },
  pages: {
    home: "client/home.html",
    lobby: "client/lobby.html",
    run: "client/run.html",
  },
  onLobbyStart(ctx: RunContextBase) {
    const humans = ctx.players.filter((player) => !player.bot);
    if (humans.length !== 2 || ctx.players.length !== 2) return { error: "Connect Four needs exactly two players.", status: 400 };
  },
  seed(_ctx: RunContextBase) {
    return randomBytes(4).readUInt32BE(0);
  },
  createRun(ctx: RunContext) {
    return {
      id: randomBytes(6).toString("hex"),
      seed: ctx.seed,
      names: ctx.players.map((player) => player.raceName),
      players: ctx.players.map((player) => ({ id: player.id, name: player.raceName })),
      title: String(ctx.settings.title || "Connect Four"),
      startedAt: Date.now(),
      paused: false,
    };
  },
};

registerTableStart(CONNECT_FOUR, openTable);
registerGameRoom(defineConnectFour);

export default connectFour;
