import { db } from "../db.ts";
import { resetLobby } from "./lobby.ts";
import { resetRateState } from "./security.ts";

const TABLES = [
  "play_users",
  "play_cosmetics",
  "play_staff",
  "play_settings",
  "play_events",
  "play_audit",
  "play_flags",
  "play_ip_binds",
  "play_ip_allowlist",
  "play_device_binds",
];

/** Clears hosted-game rows and the in-memory lobby. Used by tests. */
export function resetPlatform() {
  resetLobby();
  resetRateState();
  for (const table of TABLES) db.prepare(`DELETE FROM ${table}`).run();
}
