import type { PlayUser } from "../platform/store.ts";

export type TableStart =
  | { id: string; code: string; names: string[]; already?: boolean }
  | { error: string; status: number };

export type TableOpener = (code: string, host: PlayUser) => TableStart;

const openers = new Map<string, TableOpener>();

/** A 3D game registers how its hub room becomes a ranked run. */
export function registerTableStart(gameId: string, open: TableOpener) {
  openers.set(gameId, open);
}

export function tableOpener(gameId: string) {
  return openers.get(gameId);
}
