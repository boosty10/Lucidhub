// Vendored from boosty10/JFLO-UNO @ 660c80e3f998938251783407b612f45b551412e6
// src/lib/uno/engine.ts — see games/uno/SOURCE.md
// Type-only edits: `import type`, `.ts` specifiers, and checks required by noUncheckedIndexedAccess.

import { buildDeck, shuffle } from "./deck.ts";
import {
  isWild,
  turnTimeoutOf,
  type Card,
  type CardColor,
  type ClientGameState,
  type GameState,
  type PlayerState,
} from "./types.ts";

export interface EngineResult {
  state: GameState;
  error?: string;
}

export function logEntry(message: string) {
  return { id: `l${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, message, at: Date.now() };
}

/** Deals a fresh game: 7 cards each, one non-wild starter face up, draw pile is the rest. */
export function createGame(
  tableId: string,
  players: { userId: string; username: string; image?: string | null }[],
  opts: { turnTimeoutMs?: number; waitMs?: number; advanceCount?: number } = {},
): GameState {
  let deck = shuffle(buildDeck());

  const hands: PlayerState[] = players.map((p) => ({
    userId: p.userId,
    username: p.username,
    image: p.image ?? null,
    hand: [],
    connected: true,
    saidUno: false,
    moveCount: 0,
    fastMoveCount: 0,
  }));

  for (let i = 0; i < 7; i++) {
    for (const p of hands) {
      const card = deck.pop();
      if (card) p.hand.push(card);
    }
  }

  // Flip a number card as the starter, so the game opens on a normal color and no action
  // (Skip/Reverse/+2) takes effect before anyone has played.
  let starter: Card | undefined;
  const rest: Card[] = [];
  while (deck.length) {
    const c = deck.pop();
    if (!c) break;
    if (!starter && !isWild(c) && /^[0-9]$/.test(c.value)) {
      starter = c;
    } else {
      rest.push(c);
    }
  }
  deck = shuffle(rest);
  if (!starter) {
    // Astronomically unlikely (would require all remaining cards to be wilds), but stay safe.
    const fallback = deck.pop();
    if (!fallback) throw new Error("Deck ran out before a starter card");
    starter = fallback;
  }

  const state: GameState = {
    tableId,
    phase: opts.waitMs && opts.waitMs > 0 ? "WAITING" : "PLAYING",
    players: hands,
    turnIndex: 0,
    direction: 1,
    drawPile: deck,
    discardPile: [starter],
    currentColor: (starter.color ?? "RED") as CardColor,
    pendingDraw: 0,
    pendingDrawType: null,
    hasDrawnThisTurn: false,
    turnStartedAt: Date.now(),
    turnTimeoutMs: opts.turnTimeoutMs,
    waitingUntil: opts.waitMs && opts.waitMs > 0 ? Date.now() + opts.waitMs : null,
    arrived: [],
    winnerUserId: null,
    advanceCount: Math.max(1, Math.min(3, Math.round(opts.advanceCount ?? 1))),
    placed: [],
    advancers: [],
    log: [logEntry(opts.waitMs && opts.waitMs > 0 ? `Waiting for everyone to sit down (up to ${Math.round(opts.waitMs / 60000)} min).` : `Game started. ${hands[0]?.username} goes first.`)],
    updatedAt: Date.now(),
  };

  return state;
}

function topCard(state: GameState): Card {
  const card = state.discardPile[state.discardPile.length - 1];
  if (!card) throw new Error("Discard pile is empty");
  return card;
}

export function isPlayable(card: Card, state: GameState): boolean {
  if (state.pendingDraw > 0) {
    return state.pendingDrawType === "DRAW_TWO"
      ? card.value === "DRAW_TWO"
      : state.pendingDrawType === "WILD_DRAW_FOUR" && card.value === "WILD_DRAW_FOUR";
  }
  if (isWild(card)) return true;
  const top = topCard(state);
  if (card.color === state.currentColor) return true;
  if (!isWild(top) && card.value === top.value) return true;
  return false;
}

/** Pulls `n` cards from the draw pile, reshuffling the discard pile (minus the top card) if it runs out. */
function drawN(state: GameState, n: number): Card[] {
  const drawn: Card[] = [];
  for (let i = 0; i < n; i++) {
    if (state.drawPile.length === 0) {
      const top = state.discardPile.pop();
      if (!top) break;
      const toShuffle = state.discardPile.splice(0, state.discardPile.length);
      // Wild cards return to the pile with their color cleared.
      for (const c of toShuffle) {
        if (isWild(c)) c.chosenColor = null;
      }
      state.drawPile = shuffle(toShuffle);
      state.discardPile = [top];
      if (state.drawPile.length === 0) break; // truly out of cards
    }
    const card = state.drawPile.pop();
    if (card) drawn.push(card);
  }
  return drawn;
}

function advanceTurn(state: GameState, steps: number) {
  const n = state.players.length;
  if (!n) return;
  state.turnIndex = ((state.turnIndex + steps * state.direction) % n + n) % n;
  state.hasDrawnThisTurn = false;
  state.drawnCardId = null;
  state.turnStartedAt = Date.now();
}

function currentPlayer(state: GameState): PlayerState {
  const player = state.players[state.turnIndex];
  if (!player) throw new Error("No current player");
  return player;
}

export function playCard(
  state: GameState,
  userId: string,
  cardId: string,
  chosenColor?: CardColor,
  declareUno?: boolean,
): EngineResult {
  return playCards(state, userId, [cardId], chosenColor, declareUno);
}

const isNumberValue = (v: string) => /^[0-9]$/.test(v);

/** Plays one card, or several cards of the same NUMBER in one turn (house rule: e.g. a green 1
 *  then a yellow 1). The first card must be playable on the pile; every extra card must be the
 *  same number in any colour. The last card played sets the colour. Action and wild cards are
 *  always played one at a time. */
export function playCards(
  state: GameState,
  userId: string,
  cardIds: string[],
  chosenColor?: CardColor,
  declareUno?: boolean,
): EngineResult {
  if (state.phase !== "PLAYING") return { state, error: "Game is not in progress." };
  const player = currentPlayer(state);
  if (player.userId !== userId) return { state, error: "It's not your turn." };
  if (!Array.isArray(cardIds) || cardIds.length === 0) return { state, error: "Pick a card to play." };
  if (new Set(cardIds).size !== cardIds.length) return { state, error: "You picked the same card twice." };

  const cards: Card[] = [];
  for (const id of cardIds) {
    const c = player.hand.find((h) => h.id === id);
    if (!c) return { state, error: "You don't have that card." };
    cards.push(c);
  }
  const card = cards[0];
  if (!card) return { state, error: "Pick a card to play." };

  if (state.hasDrawnThisTurn && state.drawnCardId && (card.id !== state.drawnCardId || cards.length > 1)) {
    return { state, error: "After drawing you can only play the card you just drew — or keep it and end your turn." };
  }
  if (!isPlayable(card, state)) return { state, error: "That card can't be played right now." };
  if (cards.length > 1) {
    if (!isNumberValue(card.value)) return { state, error: "Only number cards can be dropped together." };
    if (cards.some((c) => isWild(c) || c.value !== card.value)) {
      return { state, error: "You can only drop cards with the same number together." };
    }
  }
  if (isWild(card) && !chosenColor) return { state, error: "Choose a color for the wild card." };

  // Fast-play heuristic (see lib/fastPlay.ts): a human reading their hand and the table takes
  // some visible time; a scripted/bot client tends to play within milliseconds of its turn
  // starting, every turn. Only counted on an actual accepted play (not draws/passes), and only
  // ever surfaced as a review flag — never blocks the move itself.
  const elapsedSinceTurnStart = Date.now() - state.turnStartedAt;
  player.moveCount += 1;
  if (elapsedSinceTurnStart < 350) player.fastMoveCount += 1;

  // Remove from hand, place on discard (in the order picked — the last one ends on top).
  const ids = new Set(cardIds);
  player.hand = player.hand.filter((c) => !ids.has(c.id));
  for (const c of cards) state.discardPile.push(c);
  const last = cards[cards.length - 1] ?? card;
  if (isWild(card)) {
    card.chosenColor = chosenColor!;
    state.currentColor = chosenColor!;
  } else if (last.color) {
    state.currentColor = last.color;
  }

  // UNO call bookkeeping.
  if (player.hand.length === 1) {
    player.saidUno = Boolean(declareUno);
  } else {
    player.saidUno = false;
  }

  // Out of cards: they take the next place. The game ends once enough players have gone out to
  // fill every advancing spot (or only one player would be left); otherwise the card still takes
  // effect and the rest play on for the next spot.
  let wentOut = false;
  if (player.hand.length === 0) {
    const place = (state.placed?.length ?? 0) + 1;
    const lastCards = `${cards.map(describeCard).join(" + ")} — their last card${cards.length > 1 ? "s" : ""}`;
    if (place >= spotsAtTable(state) || state.players.length <= 2) {
      state.placed = [...(state.placed ?? []), { userId: player.userId, username: player.username, image: player.image, place }];
      if (place === 1) state.log.push(logEntry(`${player.username} played ${lastCards} — and won the game!`));
      else state.log.push(logEntry(`${player.username} played ${lastCards} — and finished ${ordinal(place)}! They advance too.`));
      finishGame(state, state.placed.map((p) => p.userId));
      return { state };
    }
    wentOut = true;
    state.log.push(logEntry(`${player.username} played ${lastCards} — and finished ${ordinal(place)}! 🏆 They advance. The rest play on for ${ordinal(place + 1)} place.`));
  }

  if (cards.length > 1) {
    if (!wentOut) state.log.push(logEntry(`${player.username} dropped ${cards.length} cards: ${cards.map(describeCard).join(" + ")}.`));
    advanceTurn(state, 1);
    if (wentOut) removeFinishedPlayer(state, player);
    state.updatedAt = Date.now();
    return { state };
  }

  const cardLabel = describeCard(card);

  switch (card.value) {
    case "SKIP": {
      const skippedIndex = ((state.turnIndex + state.direction) % state.players.length + state.players.length) % state.players.length;
      const skipped = state.players[skippedIndex];
      state.log.push(logEntry(`${player.username} played ${cardLabel} — ${skipped?.username ?? "the next player"} is skipped.`));
      advanceTurn(state, 2);
      break;
    }
    case "REVERSE": {
      state.direction = state.direction === 1 ? -1 : 1;
      state.log.push(logEntry(`${player.username} played Reverse — turn order flipped.`));
      if (state.players.length === 2) {
        advanceTurn(state, 2); // acts as a skip with only 2 players
      } else {
        advanceTurn(state, 1);
      }
      break;
    }
    case "DRAW_TWO": {
      state.pendingDraw = (state.pendingDraw || 0) + 2;
      state.pendingDrawType = "DRAW_TWO";
      state.log.push(logEntry(`${player.username} played +2. The next player must stack +2 or draw ${state.pendingDraw}.`));
      advanceTurn(state, 1);
      break;
    }
    case "WILD_DRAW_FOUR": {
      state.pendingDraw = (state.pendingDraw || 0) + 4;
      state.pendingDrawType = "WILD_DRAW_FOUR";
      state.log.push(logEntry(`${player.username} played +4. The next player must stack +4 or draw ${state.pendingDraw}.`));
      advanceTurn(state, 1);
      break;
    }
    case "WILD": {
      state.log.push(logEntry(wentOut ? `Colour is now ${chosenColor}.` : `${player.username} played Wild — color is now ${chosenColor}.`));
      advanceTurn(state, 1);
      break;
    }
    default: {
      if (!wentOut) state.log.push(logEntry(`${player.username} played ${cardLabel}.`));
      advanceTurn(state, 1);
    }
  }

  if (wentOut) removeFinishedPlayer(state, player);
  state.updatedAt = Date.now();
  return { state };
}

/** How many players advance from this table: the setting, but always at least one fewer than
 *  everyone who sat down (a 2-player table sends 1 through). */
export function spotsAtTable(state: GameState) {
  const seated = new Set([...state.players.map((p) => p.userId), ...(state.placed ?? []).map((p) => p.userId)]).size;
  return Math.max(1, Math.min(state.advanceCount ?? 1, seated - 1));
}

function ordinal(n: number) {
  return n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}

/** Takes a player who just went out off the turn order (the card they played has already moved
 *  the turn on) and lists them as placed. */
function removeFinishedPlayer(state: GameState, player: PlayerState) {
  const f = state.players.indexOf(player);
  if (f < 0) return;
  const place = (state.placed?.length ?? 0) + 1;
  state.placed = [...(state.placed ?? []), { userId: player.userId, username: player.username, image: player.image, place }];
  const nextId = state.players[state.turnIndex]?.userId;
  state.players.splice(f, 1);
  let idx = state.players.findIndex((p) => p.userId === nextId);
  if (idx < 0) idx = state.players.length ? f % state.players.length : 0;
  state.turnIndex = idx;
}

/** Ends the game. `order` is the finishing order so far (best first); it's filled up to the
 *  number of advancing spots from whoever is still playing (fewest cards first). */
export function finishGame(state: GameState, order: string[], fillFrom?: PlayerState[]) {
  const spots = spotsAtTable(state);
  const result = [...order];
  const rest = [...(fillFrom ?? state.players)].filter((p) => !result.includes(p.userId)).sort((a, b) => a.hand.length - b.hand.length);
  for (const p of rest) {
    if (result.length >= spots) break;
    result.push(p.userId);
  }
  state.phase = "FINISHED";
  state.advancers = result.slice(0, spots);
  state.winnerUserId = state.advancers[0] ?? null;
  state.updatedAt = Date.now();
}

export function drawCard(state: GameState, userId: string): EngineResult {
  if (state.phase !== "PLAYING") return { state, error: "Game is not in progress." };
  const player = currentPlayer(state);
  if (player.userId !== userId) return { state, error: "It's not your turn." };
  if (state.hasDrawnThisTurn) return { state, error: "You've already drawn this turn." };

  if (state.pendingDraw > 0) {
    const amount = state.pendingDraw;
    const penaltyType = state.pendingDrawType;
    const drawn = drawN(state, amount);
    player.hand.push(...drawn);
    player.saidUno = false;
    state.log.push(logEntry(`${player.username} couldn't stack ${penaltyType === "DRAW_TWO" ? "+2" : "+4"} and drew ${drawn.length} cards. Turn passed.`));
    state.pendingDraw = 0;
    state.pendingDrawType = null;
    advanceTurn(state, 1);
    state.updatedAt = Date.now();
    return { state };
  }
  const [card] = drawN(state, 1);
  state.hasDrawnThisTurn = true;
  if (card) {
    player.hand.push(card);
    player.saidUno = false;
    state.log.push(logEntry(`${player.username} drew a card.`));
    if (!isPlayable(card, state)) {
      state.log.push(logEntry(`${player.username}'s drawn card isn't playable — turn passed automatically.`));
      advanceTurn(state, 1);
    } else {
      state.drawnCardId = card.id;
    }
  } else {
    state.log.push(logEntry(`${player.username} tried to draw, but the pile is empty.`));
  }
  state.updatedAt = Date.now();
  return { state };
}

export function passTurn(state: GameState, userId: string): EngineResult {
  if (state.phase !== "PLAYING") return { state, error: "Game is not in progress." };
  const player = currentPlayer(state);
  if (player.userId !== userId) return { state, error: "It's not your turn." };
  if (!state.hasDrawnThisTurn) return { state, error: "Draw a card before ending your turn." };

  state.log.push(logEntry(`${player.username} kept the drawn card and ended their turn.`));
  advanceTurn(state, 1);
  state.updatedAt = Date.now();
  return { state };
}

export function callUno(state: GameState, userId: string): EngineResult {
  const player = state.players.find((p) => p.userId === userId);
  if (!player) return { state, error: "Not in this game." };
  if (player.hand.length !== 1) return { state, error: "You can only call UNO with exactly one card left." };
  player.saidUno = true;
  state.log.push(logEntry(`${player.username} called UNO!`));
  state.updatedAt = Date.now();
  return { state };
}

/** Any player can catch another who has 1 card and hasn't called UNO — target draws 2 penalty cards. */
export function catchUno(state: GameState, accuserUserId: string, targetUserId: string): EngineResult {
  const accuser = state.players.find((p) => p.userId === accuserUserId);
  const target = state.players.find((p) => p.userId === targetUserId);
  if (!accuser || !target) return { state, error: "Player not found." };
  if (accuser.userId === target.userId) return { state, error: "You can't catch yourself — press UNO! instead." };
  if (target.hand.length !== 1 || target.saidUno) {
    return { state, error: `${target.username} is not catchable right now.` };
  }
  const drawn = drawN(state, 2);
  target.hand.push(...drawn);
  target.saidUno = false;
  state.log.push(logEntry(`${accuser.username} caught ${target.username} without saying UNO — they draw 2 cards.`));
  state.updatedAt = Date.now();
  return { state };
}

function describeCard(card: Card): string {
  if (isWild(card)) return card.value === "WILD" ? "Wild" : "Wild Draw Four";
  const label =
    card.value === "SKIP"
      ? "Skip"
      : card.value === "REVERSE"
        ? "Reverse"
        : card.value === "DRAW_TWO"
          ? "Draw Two"
          : card.value;
  return `${titleCase(card.color)} ${label}`;
}

function titleCase(s: string) {
  return s.charAt(0) + s.slice(1).toLowerCase();
}

export function getClientState(state: GameState, forUserId: string | null): ClientGameState {
  const top = state.discardPile.length ? state.discardPile[state.discardPile.length - 1] ?? null : null;
  const you = forUserId ? state.players.find((p) => p.userId === forUserId) ?? null : null;
  return {
    tableId: state.tableId,
    phase: state.phase,
    you: you
      ? { userId: you.userId, hand: you.hand, saidUno: you.saidUno, drawnCardId: state.turnIndex === state.players.indexOf(you) ? state.drawnCardId ?? null : null }
      : null,
    players: state.players.map((p) => ({
      userId: p.userId,
      username: p.username,
      image: p.image,
      handCount: p.hand.length,
      connected: p.connected,
      saidUno: p.saidUno,
    })),
    turnIndex: state.turnIndex,
    direction: state.direction,
    topCard: top,
    currentColor: state.currentColor,
    drawPileCount: state.drawPile.length,
    pendingDraw: state.pendingDraw,
    pendingDrawType: state.pendingDrawType ?? null,
    hasDrawnThisTurn: state.hasDrawnThisTurn,
    turnEndsAt: state.phase === "PLAYING" ? state.turnStartedAt + turnTimeoutOf(state) : null,
    turnSeconds: Math.round(turnTimeoutOf(state) / 1000),
    waitingUntil: state.phase === "WAITING" ? state.waitingUntil ?? null : null,
    arrived: state.arrived ?? [],
    winnerUserId: state.winnerUserId,
    advanceCount: spotsAtTable(state),
    placed: state.placed ?? [],
    advancers: state.advancers ?? (state.winnerUserId ? [state.winnerUserId] : []),
    log: state.log.slice(-30),
    updatedAt: state.updatedAt,
  };
}

/** Ends the grace-period wait and deals the game in: the first player's clock starts now. */
export function beginGame(state: GameState, note?: string) {
  if (state.phase !== "WAITING") return state;
  state.phase = "PLAYING";
  state.waitingUntil = null;
  state.turnStartedAt = Date.now();
  if (note) state.log.push(logEntry(note));
  state.log.push(logEntry(`Game started. ${state.players[state.turnIndex]?.username} goes first.`));
  state.updatedAt = Date.now();
  return state;
}
