// Turns a hub room into a ranked Connect Four run and writes the result back
// through the same path Duck Race uses for a finished event.

import { db } from "../../src/server/db.ts";
import { describeRoom } from "../../src/server/platform/features.ts";
import { broadcast, bumpEvent, findRun, recordResults, releaseCurrentRun, startRoster } from "../../src/server/platform/lobby.ts";
import { roleOf } from "../../src/server/platform/roles.ts";
import { eventRow, finishPlayEvent, getPlayUser, sanitizeName, uniqueLabel, writeAudit, type AuditActor, type PlayUser } from "../../src/server/platform/store.ts";
import type { RunPlayer } from "../../src/server/platform/types.ts";

export const CONNECT_FOUR = "connect-four";

export type TableStart =
  | { id: string; code: string; names: string[]; already?: boolean }
  | { error: string; status: number };

function asPlayers(code: string, hostId: string): { players: RunPlayer[] } | { error: string; status: number } {
  const room = describeRoom(CONNECT_FOUR, code, hostId);
  if (!room) return { error: "not_found", status: 404 };
  if (room.members.length !== 2) return { error: "need_two", status: 400 };
  const host = room.members.find((member) => member.host) ?? room.members[0];
  const guest = room.members.find((member) => member !== host);
  if (!host || !guest) return { error: "need_two", status: 400 };
  const used = new Set<string>();
  const players = [host, guest].map((member) => {
    const user = getPlayUser(member.id);
    const name = uniqueLabel(sanitizeName(member.displayName, "Player"), used);
    const player: RunPlayer = {
      id: member.id,
      username: user?.username ?? member.displayName,
      displayName: name,
      raceName: name,
      cosmetics: {},
      ready: true,
      role: roleOf(member.id),
    };
    return player;
  });
  return { players };
}

export function openTable(code: string, host: PlayUser): TableStart {
  const room = describeRoom(CONNECT_FOUR, code, host.discordId);
  if (!room) return { error: "not_found", status: 404 };
  if (!room.youAreHost) return { error: "forbidden", status: 403 };
  if (room.status === "running" && room.runId) {
    const live = findRun(CONNECT_FOUR, room.runId);
    return { id: room.runId, code: room.code, names: live?.names ?? [], already: true };
  }
  if (room.status !== "open") return { error: "closed", status: 409 };
  const roster = asPlayers(room.code, host.discordId);
  if ("error" in roster) return roster;
  const actor: AuditActor = { id: host.discordId, name: host.displayName, role: roleOf(host.discordId) };
  const started = startRoster(CONNECT_FOUR, actor, roster.players, {
    casual: false,
    roomCode: room.code,
    announce: false,
  });
  if ("error" in started) return started;
  db.prepare(`UPDATE play_rooms SET status = 'running', run_id = ? WHERE code = ?`).run(started.id, room.code);
  broadcast(CONNECT_FOUR, "room", { code: room.code, runId: started.id });
  return { id: started.id, code: room.code, names: started.names };
}

export function rematchTable(code: string, actor: AuditActor): TableStart {
  const room = describeRoom(CONNECT_FOUR, code, actor.id);
  if (!room?.runId) return { error: "not_found", status: 404 };
  const previous = findRun(CONNECT_FOUR, room.runId);
  if (!previous || previous.players.length !== 2) return { error: "no_race", status: 404 };
  const players: RunPlayer[] = previous.players.map((player) => {
    const user = getPlayUser(player.id);
    return {
      id: player.id,
      username: user?.username ?? player.name,
      displayName: player.name,
      raceName: player.name,
      cosmetics: {},
      ready: true,
      role: roleOf(player.id),
    };
  });
  const started = startRoster(CONNECT_FOUR, actor, players, {
    casual: false,
    roomCode: room.code,
    announce: false,
  });
  if ("error" in started) return started;
  db.prepare(`UPDATE play_rooms SET status = 'running', run_id = ? WHERE code = ?`).run(started.id, room.code);
  return { id: started.id, code: room.code, names: started.names };
}

export function settleTable(
  runId: string,
  winner: { id: string; name: string } | null,
  results: unknown[],
  actor: AuditActor,
) {
  const wrote = winner
    ? recordResults(CONNECT_FOUR, runId, winner.name, results, actor)
    : closeDraw(runId, results, actor);
  if (wrote && "ok" in wrote && wrote.ok) releaseCurrentRun(CONNECT_FOUR, runId);
  return wrote;
}

function closeDraw(runId: string, results: unknown[], actor: AuditActor) {
  const row = eventRow(CONNECT_FOUR, runId);
  if (!row) return { error: "no_race" as const, status: 404 as const };
  if (row.status !== "running") return { error: "immutable" as const, status: 409 as const };
  // A draw has no champion. finishPlayEvent still closes the event so it leaves "running",
  // and standings only award a win when the champion matches a player.
  const wrote = finishPlayEvent(runId, "", null, results);
  if (!wrote) return { error: "immutable" as const, status: 409 as const };
  writeAudit(actor, "record_results", "draw", CONNECT_FOUR, true);
  bumpEvent(CONNECT_FOUR);
  return { ok: true as const, draw: true as const };
}

/** Drops a finished table off Live Now. The result row stays. */
export function endHubRoom(code: string, runId: string) {
  db.prepare(`UPDATE play_rooms SET status = 'ended' WHERE code = ? AND run_id = ? AND status = 'running'`).run(code, runId);
}

/**
 * A Colyseus room going away is not the same as the match ending.
 * An unsettled table stays open so the next join can rebuild the room.
 * A settled match, or an explicit abandon, leaves Live Now and closes the result if it is still running.
 */
export function onTableDisposed(info: { settled: boolean; abandoned: boolean; code: string; runId: string }) {
  if (!info.code || !info.runId) return;
  if (!info.settled && !info.abandoned) return;
  if (!info.settled && info.abandoned) {
    const row = eventRow(CONNECT_FOUR, info.runId);
    if (row?.status === "running") {
      finishPlayEvent(info.runId, "", null, [{ abandoned: true }]);
      writeAudit(null, "record_results", "abandoned", CONNECT_FOUR, true);
      bumpEvent(CONNECT_FOUR);
      releaseCurrentRun(CONNECT_FOUR, info.runId);
    }
  }
  endHubRoom(info.code, info.runId);
}
