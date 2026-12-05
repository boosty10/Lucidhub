// Vendored from boosty10/JFLO-UNO @ 660c80e3f998938251783407b612f45b551412e6
// src/lib/uno/deck.ts — see games/uno/SOURCE.md

import type { Card, CardColor, NumberValue } from "./types.ts";

const COLORS: CardColor[] = ["RED", "YELLOW", "GREEN", "BLUE"];
const NUMBERS: NumberValue[] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

let idCounter = 0;
function nextId() {
  idCounter += 1;
  return `c${idCounter}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Builds a standard 108-card Uno deck. */
export function buildDeck(): Card[] {
  const cards: Card[] = [];

  for (const color of COLORS) {
    // one 0 per color
    cards.push({ id: nextId(), color, value: "0" });
    // two of each 1-9 per color
    for (const n of NUMBERS.slice(1)) {
      cards.push({ id: nextId(), color, value: n });
      cards.push({ id: nextId(), color, value: n });
    }
    // two each of Skip, Reverse, Draw Two per color
    for (const action of ["SKIP", "REVERSE", "DRAW_TWO"] as const) {
      cards.push({ id: nextId(), color, value: action });
      cards.push({ id: nextId(), color, value: action });
    }
  }

  // 4 Wild, 4 Wild Draw Four
  for (let i = 0; i < 4; i++) {
    cards.push({ id: nextId(), color: null, value: "WILD", chosenColor: null });
    cards.push({ id: nextId(), color: null, value: "WILD_DRAW_FOUR", chosenColor: null });
  }

  return cards;
}

export function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const left = a[i];
    const right = a[j];
    if (left === undefined || right === undefined) continue;
    a[i] = right;
    a[j] = left;
  }
  return a;
}
