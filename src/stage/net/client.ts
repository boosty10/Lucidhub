import { Client, type Room } from "@colyseus/sdk";

/** Same origin, under /play, so dev (port 5174) and the hub (port 3100) share one proxy and one cookie. */
export function hubClient() {
  return new Client(`${location.origin}/play/realtime`);
}

export interface TableSnap {
  phase: string;
  turn: number;
  winnerSeat: number;
  roomCode: string;
  runId: string;
  cells: number[];
  seat1: string;
  seat2: string;
  name1: string;
  name2: string;
  moveCount: number;
  rematch1: boolean;
  rematch2: boolean;
  spectators: number;
}

export function readSnap(state: {
  phase?: string;
  turn?: number;
  winnerSeat?: number;
  roomCode?: string;
  runId?: string;
  cells?: { [index: number]: number; length?: number };
  seat1?: string;
  seat2?: string;
  name1?: string;
  name2?: string;
  moveCount?: number;
  rematch1?: boolean;
  rematch2?: boolean;
  spectators?: number;
}): TableSnap {
  const cells: number[] = [];
  for (let i = 0; i < 42; i++) cells.push(Number(state.cells?.[i] ?? 0));
  return {
    phase: String(state.phase ?? "playing"),
    turn: Number(state.turn ?? 1),
    winnerSeat: Number(state.winnerSeat ?? 0),
    roomCode: String(state.roomCode ?? ""),
    runId: String(state.runId ?? ""),
    cells,
    seat1: String(state.seat1 ?? ""),
    seat2: String(state.seat2 ?? ""),
    name1: String(state.name1 ?? ""),
    name2: String(state.name2 ?? ""),
    moveCount: Number(state.moveCount ?? 0),
    rematch1: Boolean(state.rematch1),
    rematch2: Boolean(state.rematch2),
    spectators: Number(state.spectators ?? 0),
  };
}

export type TableRoom = Room;
