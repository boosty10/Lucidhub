// Dev-only stress run. Uses the real engine on synthetic names. Never writes a ban
// and never runs unless DEV_FAKE_LOGIN is on.

import { createGame, drawCard, isPlayable, passTurn, playCard } from "./logic/engine.ts";
import { isWild, type CardColor, type GameState, type PlayerState } from "./logic/types.ts";

function colorCount(player: PlayerState): CardColor {
  const counts: Record<CardColor, number> = { RED: 0, YELLOW: 0, GREEN: 0, BLUE: 0 };
  for (const card of player.hand) if (card.color) counts[card.color] += 1;
  return (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] as CardColor) ?? "RED";
}

function step(state: GameState) {
  const player = state.players[state.turnIndex];
  if (!player || state.phase !== "PLAYING") return;
  const playable = player.hand.filter((card) => isPlayable(card, state));
  const choice = playable.find((card) => !isWild(card)) ?? playable[0];
  if (state.pendingDraw > 0) {
    if (choice) playCard(state, player.userId, choice.id, isWild(choice) ? colorCount(player) : undefined, true);
    else drawCard(state, player.userId);
    return;
  }
  if (state.hasDrawnThisTurn) {
    const drawn = player.hand.find((card) => card.id === state.drawnCardId);
    if (drawn && isPlayable(drawn, state)) playCard(state, player.userId, drawn.id, isWild(drawn) ? colorCount(player) : undefined, true);
    else passTurn(state, player.userId);
    return;
  }
  if (choice) playCard(state, player.userId, choice.id, isWild(choice) ? colorCount(player) : undefined, player.hand.length === 2);
  else drawCard(state, player.userId);
}

function playTable(players: { userId: string; username: string }[]) {
  const state = createGame(`sim-${players.length}`, players, { turnTimeoutMs: 1000, advanceCount: 1 });
  let guard = 0;
  while (state.phase === "PLAYING" && guard++ < 4000) {
    const logs = state.log.length;
    const turn = state.turnIndex;
    step(state);
    if (state.phase === "PLAYING" && state.log.length === logs && state.turnIndex === turn) break;
  }
  return state.winnerUserId;
}

/** 4–200 synthetic players, tables of 5, winners advance. Nothing is stored on a real Discord id. */
export function simulateCrowd(count: number) {
  const n = Math.max(4, Math.min(200, Math.floor(count) || 4));
  let field = Array.from({ length: n }, (_, index) => ({ userId: `sim-${index + 1}`, username: `Sim ${index + 1}` }));
  let tables = 0;
  while (field.length > 1) {
    if (field.length <= 5) {
      const winnerId = playTable(field);
      const winner = field.find((player) => player.userId === winnerId) ?? field[0]!;
      tables += 1;
      return { players: n, tables, champion: winner.username, championId: winner.userId };
    }
    const next: typeof field = [];
    for (let i = 0; i < field.length; i += 5) {
      const group = field.slice(i, i + 5);
      if (group.length === 1) {
        next.push(group[0]!);
        continue;
      }
      const winnerId = playTable(group);
      tables += 1;
      next.push(group.find((player) => player.userId === winnerId) ?? group[0]!);
    }
    field = next;
  }
  const winner = field[0]!;
  return { players: n, tables, champion: winner.username, championId: winner.userId };
}
