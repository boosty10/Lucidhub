import { db } from "../db.ts";
import { resetFeatureState } from "./features.ts";
import { resetLobby } from "./lobby.ts";
import { listModules } from "./registry.ts";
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
  "play_chat",
  "play_chat_mutes",
  "play_rooms",
  "play_room_members",
  "play_backups",
];

/** Clears hosted-game rows and the in-memory lobby. Used by tests. */
export function resetPlatform() {
  for (const loaded of listModules()) loaded.game.reset?.();
  resetLobby();
  resetRateState();
  resetFeatureState();
  for (const table of TABLES) db.prepare(`DELETE FROM ${table}`).run();
}
