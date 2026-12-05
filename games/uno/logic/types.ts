// Vendored from boosty10/JFLO-UNO @ 660c80e3f998938251783407b612f45b551412e6
// src/lib/uno/types.ts — see games/uno/SOURCE.md

export type CardColor = "RED" | "YELLOW" | "GREEN" | "BLUE";
export type WildColor = CardColor; // color chosen for a wild card once played

export type NumberValue = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
export type ActionValue = "SKIP" | "REVERSE" | "DRAW_TWO";
export type WildValue = "WILD" | "WILD_DRAW_FOUR";

export interface ColoredCard {
  id: string;
  color: CardColor;
  value: NumberValue | ActionValue;
}

export interface WildCard {
  id: string;
  color: null;
  value: WildValue;
  /** Color chosen by the player who played it; null while sitting in a hand/deck. */
  chosenColor?: CardColor | null;
}

export type Card = ColoredCard | WildCard;

export function isWild(card: Card): card is WildCard {
  return card.color === null;
}

export interface PlayerState {
  userId: string;
  username: string;
  image: string | null;
  hand: Card[];
  connected: boolean;
  saidUno: boolean;
  /** Move-timing counters for the fast-play heuristic (see lib/fastPlay.ts) — never sent to
   *  the client (getClientState whitelists fields), purely a server-side signal. */
  moveCount: number;
  fastMoveCount: number;
}

export type GamePhase = "WAITING" | "PLAYING" | "FINISHED";

export interface GameLogEntry {
  id: string;
  message: string;
  at: number;
}

export interface GameState {
  tableId: string;
  phase: GamePhase;
  players: PlayerState[];
  turnIndex: number;
  direction: 1 | -1;
  drawPile: Card[];
  discardPile: Card[];
  currentColor: CardColor;
  /** Accumulated draw penalty; only the same draw-card type may stack. */
  pendingDraw: number;
  pendingDrawType?: "DRAW_TWO" | "WILD_DRAW_FOUR" | null;
  /** Whether the current player has already drawn a card this turn (max one voluntary draw/turn). */
  hasDrawnThisTurn: boolean;
  /** The card the current player just drew, if they kept their turn — the only card they may
   *  play for the rest of this turn (official rule). Cleared when the turn advances. */
  drawnCardId?: string | null;
  /** When the current player's turn began (ms epoch) — used to run the per-turn clock. */
  turnStartedAt: number;
  /** Per-tournament turn clock (ms). Missing on games dealt before this setting existed → 30s. */
  turnTimeoutMs?: number;
  /** While phase is WAITING: when the grace period ends, and who has shown up so far. */
  waitingUntil?: number | null;
  arrived?: string[];
  winnerUserId: string | null;
  /** How many players advance from this table (1 = winner only; 2 = top two). Missing → 1. */
  advanceCount?: number;
  /** Players who have gone out (emptied their hand), in finishing order. They leave `players`
   *  (so turn order only includes people still playing) and are listed here instead. */
  placed?: PlacedPlayer[];
  /** Set when the game is FINISHED: everyone who advances, in order (1st, 2nd…). */
  advancers?: string[];
  log: GameLogEntry[];
  updatedAt: number;
}

export interface PlacedPlayer {
  userId: string;
  username: string;
  image: string | null;
  place: number;
}

/** Default time a player has to act before they're auto-passed (tournaments can override it). */
export const TURN_TIMEOUT_MS = 30_000;
export const MIN_TURN_SECONDS = 10;
export const MAX_TURN_SECONDS = 120;

export function turnTimeoutOf(state: { turnTimeoutMs?: number }) {
  return state.turnTimeoutMs && state.turnTimeoutMs > 0 ? state.turnTimeoutMs : TURN_TIMEOUT_MS;
}

/** Snapshot sent to a specific client: same as GameState but other players' hands are counts, not cards. */
export interface ClientGameState {
  tableId: string;
  phase: GamePhase;
  you: {
    userId: string;
    hand: Card[];
    saidUno: boolean;
    /** Set after you draw a playable card: the only card you may play this turn. */
    drawnCardId: string | null;
  } | null;
  players: {
    userId: string;
    username: string;
    image: string | null;
    handCount: number;
    connected: boolean;
    saidUno: boolean;
  }[];
  turnIndex: number;
  direction: 1 | -1;
  topCard: Card | null;
  currentColor: CardColor;
  drawPileCount: number;
  pendingDraw: number;
  pendingDrawType: "DRAW_TWO" | "WILD_DRAW_FOUR" | null;
  hasDrawnThisTurn: boolean;
  /** Epoch ms when the current player's turn will be auto-passed. Null when the game isn't in progress. */
  turnEndsAt: number | null;
  /** Length of a full turn at this table, in seconds. */
  turnSeconds: number;
  /** Grace period (phase WAITING): when the table starts anyway, and who's here. */
  waitingUntil: number | null;
  arrived: string[];
  winnerUserId: string | null;
  advanceCount: number;
  placed: PlacedPlayer[];
  advancers: string[];
  log: GameLogEntry[];
  updatedAt: number;
}
