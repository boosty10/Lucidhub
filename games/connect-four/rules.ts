// Connect Four rules. The server is the only place a move becomes real.
// Row 0 is the bottom of the board, so gravity is "the lowest empty cell".

export const ROWS = 6;
export const COLS = 7;
export const CELLS = ROWS * COLS;

export type Seat = 1 | 2;
export type Cell = 0 | Seat;

export function emptyBoard(): Cell[] {
  return Array.from({ length: CELLS }, () => 0);
}

export function cellIndex(row: number, col: number) {
  return row * COLS + col;
}

export function dropDisc(cells: readonly Cell[], col: number, player: Seat): { cells: Cell[]; row: number } | { error: "column" | "full" } {
  if (!Number.isInteger(col) || col < 0 || col >= COLS) return { error: "column" };
  let row = -1;
  for (let r = 0; r < ROWS; r++) {
    if (cells[cellIndex(r, col)] === 0) {
      row = r;
      break;
    }
  }
  if (row < 0) return { error: "full" };
  const next = cells.slice() as Cell[];
  next[cellIndex(row, col)] = player;
  return { cells: next, row };
}

const DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function fourFrom(cells: readonly Cell[], row: number, col: number, dr: number, dc: number, player: Seat) {
  for (let step = 0; step < 4; step++) {
    const r = row + dr * step;
    const c = col + dc * step;
    if (r < 0 || c < 0 || r >= ROWS || c >= COLS || cells[cellIndex(r, c)] !== player) return false;
  }
  return true;
}

/** 0 when nobody has four in a row. */
export function findWinner(cells: readonly Cell[]): 0 | Seat {
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const player = cells[cellIndex(row, col)];
      if (player !== 1 && player !== 2) continue;
      for (const [dr, dc] of DIRECTIONS) {
        if (fourFrom(cells, row, col, dr, dc, player)) return player;
      }
    }
  }
  return 0;
}

export function isBoardFull(cells: readonly Cell[]) {
  for (let i = 0; i < cells.length; i++) if (cells[i] === 0) return false;
  return cells.length === CELLS;
}

export type DropError = "column" | "full" | "turn" | "over" | "spectator";

export class ConnectFourMatch {
  cells: Cell[] = emptyBoard();
  turn: Seat = 1;
  phase: "playing" | "won" | "draw" = "playing";
  winner: 0 | Seat = 0;
  rematch: [boolean, boolean] = [false, false];

  drop(seat: Seat, col: number): { ok: true; row: number; over: boolean } | { ok: false; error: DropError } {
    if (this.phase !== "playing") return { ok: false, error: "over" };
    if (seat !== this.turn) return { ok: false, error: "turn" };
    const placed = dropDisc(this.cells, col, seat);
    if ("error" in placed) return { ok: false, error: placed.error };
    this.cells = placed.cells;
    const winner = findWinner(this.cells);
    if (winner) {
      this.phase = "won";
      this.winner = winner;
    } else if (isBoardFull(this.cells)) {
      this.phase = "draw";
    } else {
      this.turn = seat === 1 ? 2 : 1;
    }
    return { ok: true, row: placed.row, over: this.phase !== "playing" };
  }

  voteRematch(seat: Seat): { ok: true; ready: boolean } | { ok: false; error: "playing" } {
    if (this.phase === "playing") return { ok: false, error: "playing" };
    this.rematch[seat - 1] = true;
    return { ok: true, ready: this.rematch[0] && this.rematch[1] };
  }

  reset() {
    this.cells = emptyBoard();
    this.turn = 1;
    this.phase = "playing";
    this.winner = 0;
    this.rematch = [false, false];
  }
}

export type SeatRole = "seat1" | "seat2" | "spectator";

/** A spectator never gets a turn. A bad column never reaches the board. */
export function decideDrop(match: ConnectFourMatch, role: SeatRole, col: unknown) {
  if (role === "spectator") return { ok: false as const, error: "spectator" as const };
  if (typeof col !== "number" || !Number.isInteger(col)) return { ok: false as const, error: "column" as const };
  return match.drop(role === "seat1" ? 1 : 2, col);
}
