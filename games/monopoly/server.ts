import type { GameModule } from "../../src/server/platform/types.ts";

// The supplied engine owns its local seating, turns, bots, and browser history.
// Do not create shared hub runs: those would be independent games on each device.
const localOnly = () => ({
  error: "JFLO Estates uses a local table. Open /play/monopoly and seat 2–6 humans or bots on the same screen.",
  status: 409,
});

const monopoly: GameModule = {
  manifest: {
    id: "monopoly",
    name: "JFLO Estates · Monopoly",
    icon: "🏘️",
    description: "Buy, build, collect rent, and outlast the table. Local play for 2–6 humans or bots sharing one screen.",
    minPlayers: 2,
    maxPlayers: 6,
    playMode: "local",
    homeLabel: "Local table",
    settings: [],
  },
  pages: {
    home: "public/index.html",
    lobby: "public/index.html",
    run: "public/index.html",
  },
  clientEntry: "public/index.html",
  onLobbyStart: localOnly,
  seed: () => 0,
  createRun: localOnly,
};

export default monopoly;
