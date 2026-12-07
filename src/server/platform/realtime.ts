import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { WebSocketServer } from "ws";
import { findSessionRow } from "../db.ts";
import { isColyseusUpgrade } from "../multiplayer/paths.ts";
import { addSocket, currentRun, joinLobby, removeSocket, socketHello } from "./lobby.ts";
import { getModule } from "./registry.ts";
import { blockedList } from "./security.ts";

function cookie(header: string | undefined, name: string) {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

export function attachRealtime(app: FastifyInstance) {
  const wss = new WebSocketServer({ noServer: true });
  app.server.on("upgrade", (req, socket, head) => {
    if (isColyseusUpgrade(req.url)) return;
    const url = new URL(req.url || "/", "http://localhost");
    let gameId = url.searchParams.get("game");
    if (url.pathname === "/ducks/ws") gameId = "duck-race";
    if (url.pathname !== "/play/ws" && url.pathname !== "/ducks/ws") {
      socket.destroy();
      return;
    }
    if (!gameId || !getModule(gameId)) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    const token = cookie(req.headers.cookie, "hub_sid");
    const row = token ? findSessionRow(createHash("sha256").update(token).digest("hex")) : null;
    if (!row) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const id = gameId;
    wss.handleUpgrade(req, socket, head, (ws) => {
      addSocket(id, row.discordId, ws);
      if (!blockedList(row)?.length) joinLobby(id, row.discordId);
      ws.send(socketHello(id));
      const run = currentRun(id);
      if (run) ws.send(JSON.stringify({ type: "race", race: { id: run.id } }));
      ws.on("close", () => removeSocket(id, row.discordId, ws));
    });
  });
  app.addHook("onClose", async () => {
    wss.close();
  });
}
