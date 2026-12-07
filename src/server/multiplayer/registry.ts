import { Room, type Server } from "colyseus";

type Define = (server: Server) => void;

const defs: Define[] = [];
const defined = new Set<string>();

/** A hosted game calls this when its module loads. The hub applies it once the server exists. */
export function registerGameRoom(define: Define) {
  defs.push(define);
}

export function applyGameRooms(server: Server) {
  for (const define of defs) define(server);
}

/** One room instance per hub room code. Defining twice (tests rebuild the app) is ignored. */
export function defineRoomOnce(server: Server, name: string, room: abstract new (...args: never[]) => Room) {
  if (defined.has(name)) return;
  defined.add(name);
  const definedRoom = server.define(name, room as unknown as typeof Room);
  definedRoom.filterBy(["code"]);
}
