import { CloseCode, Room, ServerError, type AuthContext, type Client, type Server } from "colyseus";
import { describeRoom } from "../../src/server/platform/features.ts";
import { findRun } from "../../src/server/platform/lobby.ts";
import { roleOf } from "../../src/server/platform/roles.ts";
import { getPlayUser } from "../../src/server/platform/store.ts";
import { sessionFromCookieHeader } from "../../src/server/auth.ts";
import { allowMessage, forgetMessageKey } from "../../src/server/multiplayer/rate.ts";
import { defineRoomOnce } from "../../src/server/multiplayer/registry.ts";
import { CELLS, ConnectFourMatch, decideDrop, type SeatRole } from "./rules.ts";
import { ConnectFourState } from "./state.ts";
import { CONNECT_FOUR, endHubRoom, rematchTable, settleTable } from "./table.ts";

export const CONNECT_FOUR_ROOM = "connect_four";

interface SeatAuth {
  discordId: string;
  username: string;
  displayName: string;
}

function seatFromCookie(context: AuthContext): SeatAuth {
  const session = sessionFromCookieHeader(context.headers.get("cookie") ?? undefined);
  if (!session) throw new ServerError(401, "Sign in with Discord first.");
  const user = getPlayUser(session.discordId);
  return {
    discordId: session.discordId,
    username: session.username,
    displayName: user?.displayName || session.username,
  };
}

function readAuth(auth: unknown): SeatAuth | null {
  if (!auth || typeof auth !== "object") return null;
  const row = auth as SeatAuth;
  return typeof row.discordId === "string" && row.discordId ? row : null;
}

export class ConnectFourRoom extends Room<{ state: ConnectFourState }> {
  match = new ConnectFourMatch();
  roles = new Map<string, SeatRole>();
  settled = false;

  /** Rejects the seat reservation when the Discord cookie is missing. The instance join never trusts the body. */
  static async onAuth(_token: string, _options: unknown, context: AuthContext) {
    return seatFromCookie(context);
  }

  onCreate(options: { code?: string }) {
    const code = String(options?.code ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9-]{4,16}$/.test(code)) throw new ServerError(400, "Bad room code.");
    const hubRoom = describeRoom(CONNECT_FOUR, code, "");
    if (!hubRoom || hubRoom.status !== "running" || !hubRoom.runId) throw new ServerError(409, "That table has not started.");
    const run = findRun(CONNECT_FOUR, hubRoom.runId);
    const seat1 = run?.players[0];
    const seat2 = run?.players[1];
    if (!seat1 || !seat2) throw new ServerError(409, "That table has no players.");
    this.maxClients = 12;
    const state = new ConnectFourState();
    state.roomCode = hubRoom.code;
    state.runId = run.id;
    state.seat1 = seat1.id;
    state.seat2 = seat2.id;
    state.name1 = seat1.name;
    state.name2 = seat2.name;
    for (let i = 0; i < CELLS; i++) state.cells.push(0);
    this.setState(state);

    this.onMessage("drop", (client, message: unknown) => {
      if (!allowMessage(`c4:${client.sessionId}`)) return;
      const col = message && typeof message === "object" ? (message as { col?: unknown }).col : undefined;
      const role = this.roles.get(client.sessionId) ?? "spectator";
      const result = decideDrop(this.match, role, col);
      if (!result.ok) return;
      this.pushBoard();
      if (result.over) this.finish();
    });

    this.onMessage("rematch", (client) => {
      if (!allowMessage(`c4:${client.sessionId}`)) return;
      const role = this.roles.get(client.sessionId);
      if (role !== "seat1" && role !== "seat2") return;
      const vote = this.match.voteRematch(role === "seat1" ? 1 : 2);
      if (!vote.ok) return;
      this.state.rematch1 = this.match.rematch[0];
      this.state.rematch2 = this.match.rematch[1];
      if (vote.ready) this.rematch();
    });
  }

  onJoin(client: Client) {
    const auth = readAuth(client.auth);
    if (!auth) throw new ServerError(401, "Sign in with Discord first.");
    const wanted: SeatRole | null = auth.discordId === this.state.seat1 ? "seat1" : auth.discordId === this.state.seat2 ? "seat2" : null;
    const taken = wanted ? [...this.roles.values()].includes(wanted) : false;
    const role: SeatRole = wanted && !taken ? wanted : "spectator";
    this.roles.set(client.sessionId, role);
    if (role === "spectator") this.state.spectators = Math.min(255, this.state.spectators + 1);
  }

  async onLeave(client: Client, code?: number) {
    const role = this.roles.get(client.sessionId);
    if ((role === "seat1" || role === "seat2") && code !== CloseCode.CONSENTED) {
      try {
        await this.allowReconnection(client, 20);
        return;
      } catch {
        // The Discord id still owns the seat. A later join with the same account takes it back.
      }
    }
    this.roles.delete(client.sessionId);
    forgetMessageKey(`c4:${client.sessionId}`);
    if (role === "spectator" && this.state.spectators > 0) this.state.spectators -= 1;
  }

  onDispose() {
    if (!this.state?.roomCode || !this.state.runId) return;
    endHubRoom(this.state.roomCode, this.state.runId);
  }

  private pushBoard() {
    for (let i = 0; i < CELLS; i++) this.state.cells[i] = this.match.cells[i] ?? 0;
    this.state.turn = this.match.turn;
    this.state.moveCount += 1;
    this.state.phase = this.match.phase;
    this.state.winnerSeat = this.match.winner;
  }

  private finish() {
    if (this.settled) return;
    this.settled = true;
    const winner = this.match.winner === 1
      ? { id: this.state.seat1, name: this.state.name1 }
      : this.match.winner === 2
        ? { id: this.state.seat2, name: this.state.name2 }
        : null;
    settleTable(
      this.state.runId,
      winner,
      [{ winner: winner?.name ?? "", grid: this.match.cells.slice() }],
      { id: this.state.seat1, name: this.state.name1, role: roleOf(this.state.seat1) },
    );
  }

  private rematch() {
    const next = rematchTable(this.state.roomCode, { id: this.state.seat1, name: this.state.name1, role: roleOf(this.state.seat1) });
    if ("error" in next) return;
    this.match.reset();
    this.settled = false;
    this.state.runId = next.id;
    this.state.phase = "playing";
    this.state.turn = 1;
    this.state.winnerSeat = 0;
    this.state.rematch1 = false;
    this.state.rematch2 = false;
    this.state.moveCount = 0;
    for (let i = 0; i < CELLS; i++) this.state.cells[i] = 0;
  }
}

export function defineConnectFour(server: Server) {
  defineRoomOnce(server, CONNECT_FOUR_ROOM, ConnectFourRoom);
}
