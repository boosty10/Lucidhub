// Contract for a hosted game module. Duck Race is the first one; copy games/example to add another.

export type SettingType = "text" | "number" | "boolean" | "select";

export interface SettingField {
  key: string;
  label: string;
  type: SettingType;
  /** Shown when the host has not saved a value yet. */
  default: string | number | boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  options?: { value: string; label: string }[];
  help?: string;
}

export interface GameManifest {
  id: string;
  name: string;
  icon: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  /** Hidden from the public games list until this is removed. */
  skeleton?: boolean;
  /**
   * Playable, but not listed for everyone. Staff still see it on the hub.
   * A direct link works for any signed-in player, so a table can be shared.
   */
  beta?: boolean;
  /** The match result is written by the server. A browser cannot POST a champion. */
  serverResults?: boolean;
  /** Player-facing URL prefix. Defaults to `/play/<id>`. Duck Race uses `/ducks`. */
  path?: string;
  homeLabel?: string;
  settings: SettingField[];
  features?: {
    /** The module has a cosmetics editor (color, accessory, …). */
    cosmetics?: boolean;
  };
}

export type StaffRole = "owner" | "admin" | "mod" | "player";

export type SettingValues = Record<string, string | number | boolean>;

export interface RunPlayer {
  id: string;
  username: string;
  displayName: string;
  raceName: string;
  cosmetics: Record<string, unknown>;
  ready: boolean;
  role: StaffRole;
  bot?: boolean;
}

export interface RunContextBase {
  gameId: string;
  players: RunPlayer[];
  settings: SettingValues;
  actorId: string;
}

export interface RunContext extends RunContextBase {
  seed: number;
}

export interface RunRecord {
  id: string;
  seed: number;
  names: string[];
  players: { id: string; name: string; colorId?: string; accessoryId?: string }[];
  title: string;
  startedAt: number;
  paused: boolean;
  looks?: Record<string, { colorId: string; accessoryId: string }>;
  finalMode?: string;
  hazards?: boolean;
  events?: boolean;
  chaos?: string;
  cheerEnabled?: boolean;
  groups?: number;
  luckyLosers?: number;
  branding?: string;
  viewer?: string;
  follow?: string | boolean;
}

export interface RunError {
  error: string;
  status: number;
}

export function isRunError(v: RunRecord | RunError): v is RunError {
  return typeof (v as RunError).error === "string" && typeof (v as RunError).status === "number" && !Array.isArray((v as RunRecord).names);
}

/** Server half of a hosted game. The hub calls these hooks; the module never sees Discord tokens. */
export interface GameModule {
  manifest: GameManifest;
  /**
   * HTML files relative to the module directory.
   * Missing pages fall back to the shared lobby, run, and profile screens.
   */
  pages?: { home?: string; lobby?: string; run?: string };
  /** Browser entry for the game itself, relative to the module directory. Documented for the next game. */
  clientEntry?: string;
  onLobbyStart?(ctx: RunContextBase): void | RunError;
  seed(ctx: RunContextBase): number;
  createRun(ctx: RunContext): RunRecord | RunError;
  sanitizeCosmetics?(input: Record<string, unknown>, prev: Record<string, unknown>): Record<string, unknown>;
  randomizeCosmetics?(current: Record<string, unknown>, index: number): Record<string, unknown>;
}

export interface PublicMember {
  id: string;
  username: string;
  displayName: string;
  avatar: string;
  colorId: string;
  accessoryId: string;
  ready: boolean;
  connected: boolean;
  spectator: boolean;
  role: StaffRole;
  isAdmin: boolean;
  bot?: boolean;
}
