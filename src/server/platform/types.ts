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
  /** Local tables share one browser and do not wait for an online host. */
  playMode?: "local" | "online";
  /** Hidden from the public games list until this is removed. */
  skeleton?: boolean;
  /** Player-facing URL prefix. Defaults to `/play/<id>`. Duck Race uses `/ducks`. */
  path?: string;
  /** Room codes look like `<prefix>-XXXX`. Duck Race keeps DUCK. */
  roomPrefix?: string;
  /**
   * The seed is the deck order. Do not send it to browsers. Duck Race still shares its seed
   * because every client replays the same race from it.
   */
  concealSeed?: boolean;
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
  /** True for a private or practice room. Lobby tournaments leave this unset. */
  casual?: boolean;
  /** Set when the match belongs to a private or practice room. */
  roomCode?: string | null;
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
  /** Per-player view of a live match. Omit hands that are not the viewer's. */
  matchView?(runId: string, viewerId: string): unknown | null;
  /** A seated player's move. Return `{ error, status }` to reject it. */
  matchAction?(runId: string, viewerId: string, body: Record<string, unknown>): { error: string; status: number } | Record<string, unknown> | null;
  /** Blocks a client-posted champion that the live match does not agree with. */
  confirmResults?(runId: string, champion: string): void | RunError;
  /** Drops in-memory match state. Tests call this between cases. */
  reset?(): void;
  /** Extra HTTP routes for this game. Called once when the hub starts. */
  extraRoutes?(app: import("fastify").FastifyInstance): void;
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
