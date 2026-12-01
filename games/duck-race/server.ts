// Duck Race, the first hosted game. The river, bracket, brawl, and trophy ceremony live in game/.
// This file only tells the hub how to turn a lobby into one shared race.

import { randomBytes } from "node:crypto";
import type { GameModule, RunContext, RunContextBase, RunRecord } from "../../src/server/platform/types.ts";

export const COLORS = new Set(["sunshine", "apricot", "coral", "cherry", "mint", "seafoam", "sky", "blueberry", "lavender", "grape", "blush", "cocoa", "ink", "snow"]);
export const ACCESSORIES = new Set(["none", "top-hat", "crown", "sunglasses", "cowboy-hat", "party-hat", "bow", "headphones", "pirate-hat", "santa-hat", "chain", "wizard-hat", "halo"]);

const COLOR_LIST = [...COLORS];
const ACCESSORY_LIST = [...ACCESSORIES].filter((id) => id !== "none");

function pick(input: Record<string, unknown>, prev: Record<string, unknown>) {
  const colorId = COLORS.has(String(input.colorId)) ? String(input.colorId) : COLORS.has(String(prev.colorId)) ? String(prev.colorId) : "sunshine";
  const accessoryId = ACCESSORIES.has(String(input.accessoryId))
    ? String(input.accessoryId)
    : ACCESSORIES.has(String(prev.accessoryId))
      ? String(prev.accessoryId)
      : "none";
  return { colorId, accessoryId };
}

const duckRace: GameModule = {
  manifest: {
    id: "duck-race",
    name: "Duck Race",
    icon: "🦆",
    description: "A shared knockout on the river. Heats, hazards, a bathtub-brawl final, and a trophy ceremony.",
    minPlayers: 2,
    maxPlayers: 1000,
    path: "/ducks",
    homeLabel: "My duck",
    features: { cosmetics: true },
    settings: [
      { key: "title", label: "Title", type: "text", default: "Knockout Duck Race", maxLength: 70 },
      { key: "branding", label: "Branding line", type: "text", default: "", maxLength: 80 },
      { key: "hazards", label: "Hazards", type: "boolean", default: true, help: "River obstacles" },
      { key: "events", label: "Random events", type: "boolean", default: true, help: "Surprises on the river" },
      { key: "cheer", label: "Cheer button", type: "boolean", default: true },
      {
        key: "chaos",
        label: "Chaos",
        type: "select",
        default: "normal",
        options: [
          { value: "low", label: "Low" },
          { value: "normal", label: "Normal" },
          { value: "high", label: "High" },
        ],
      },
      {
        key: "finalMode",
        label: "Final",
        type: "select",
        default: "brawl",
        options: [
          { value: "brawl", label: "Bathtub brawl" },
          { value: "race", label: "Regular race" },
        ],
      },
      { key: "groups", label: "Groups", type: "number", default: 0, min: 0, max: 64 },
      { key: "luckyLosers", label: "Lucky losers", type: "number", default: 0, min: 0, max: 64 },
    ],
  },
  pages: {
    home: "client/duck.html",
    lobby: "client/lobby.html",
    run: "client/race.html",
  },
  clientEntry: "game/index.html",
  onLobbyStart(_ctx: RunContextBase) {
    // The roster is already the server lobby. Client-supplied names are ignored.
  },
  seed(_ctx: RunContextBase) {
    return randomBytes(4).readUInt32BE(0);
  },
  createRun(ctx: RunContext): RunRecord {
    const looks: Record<string, { colorId: string; accessoryId: string }> = {};
    const names = ctx.players.map((player) => {
      const look = pick(player.cosmetics, {});
      looks[player.raceName] = look;
      return player.raceName;
    });
    const settings = ctx.settings;
    return {
      id: randomBytes(6).toString("hex"),
      seed: ctx.seed,
      names,
      looks,
      players: ctx.players.map((player) => {
        const look = looks[player.raceName] ?? { colorId: "sunshine", accessoryId: "none" };
        return { id: player.id, name: player.raceName, colorId: look.colorId, accessoryId: look.accessoryId };
      }),
      title: String(settings.title || "Knockout Duck Race"),
      finalMode: settings.finalMode === "race" ? "race" : "brawl",
      hazards: Boolean(settings.hazards),
      events: Boolean(settings.events),
      chaos: String(settings.chaos || "normal"),
      cheerEnabled: settings.cheer !== false,
      groups: Number(settings.groups) || 0,
      luckyLosers: Number(settings.luckyLosers) || 0,
      branding: String(settings.branding || ""),
      startedAt: Date.now(),
      paused: false,
    };
  },
  sanitizeCosmetics(input, prev) {
    return pick(input, prev);
  },
  randomizeCosmetics() {
    return {
      colorId: COLOR_LIST[Math.floor(Math.random() * COLOR_LIST.length)] ?? "sunshine",
      accessoryId: ACCESSORY_LIST[Math.floor(Math.random() * ACCESSORY_LIST.length)] ?? "crown",
    };
  },
};

export default duckRace;
