// Shared sign-in finish for Discord OAuth and the local dev login. One session, then the security gate.

import { randomBytes } from "node:crypto";
import type { SessionExtras } from "../db.ts";
import { joinLobby } from "./lobby.ts";
import { gameFromPath, getModule, publicPath } from "./registry.ts";
import { ensureDevice, rememberBindings, securityGate, type GateInput } from "./security.ts";
import { getPlayUser } from "./store.ts";

export interface PlayLoginResult {
  extras: SessionExtras;
  blocked: string[];
  joinedGame: string | null;
}

export function completePlayLogin(discordId: string, info: GateInput, next: string | null, devIp: string | null): PlayLoginResult {
  const user = getPlayUser(discordId);
  const displayName = user?.displayName || "Duck";
  const gate = securityGate({ id: discordId, displayName }, info);
  rememberBindings(discordId, info, gate.ipHash, gate.errors);
  const joinedGame = gameFromPath(next);
  if (joinedGame) joinLobby(joinedGame, discordId, { spectator: gate.errors.length > 0 });
  return {
    blocked: gate.errors,
    joinedGame,
    extras: {
      csrf: randomBytes(16).toString("hex"),
      blocked: gate.errors.length ? JSON.stringify(gate.errors) : null,
      ipHash: gate.ipHash,
      deviceId: info.deviceId,
      devIp,
    },
  };
}

export function blockedLanding(joinedGame: string | null, error: string): string {
  if (joinedGame) {
    const game = getModule(joinedGame);
    if (game) return `${publicPath(game)}?error=${encodeURIComponent(error)}`;
  }
  return `/play?error=${encodeURIComponent(error)}`;
}

export { ensureDevice };
