import type { FastifyInstance } from "fastify";
import { createAuthContext, matchMaker, Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { setTransport } from "@colyseus/core/Transport";
import { sessionFromCookieHeader, sessionFromRequest } from "../auth.ts";
import { blockedList } from "../platform/security.ts";
import { getPlayUser, upsertPlayUser } from "../platform/store.ts";
import { allowMessage } from "./rate.ts";
import { isColyseusUpgrade, REALTIME_PREFIX } from "./paths.ts";
import { applyGameRooms } from "./registry.ts";
import { tableOpener } from "./tables.ts";

let transport: WebSocketTransport | null = null;
let ready: Promise<void> | null = null;

async function boot(socketTransport: WebSocketTransport) {
  matchMaker.setHealthChecksEnabled(false);
  const server = new Server({
    transport: socketTransport,
    greet: false,
    gracefullyShutdown: false,
  });
  await matchMaker.onReady;
  await matchMaker.accept();
  applyGameRooms(server);
  setTransport(socketTransport);
}

/**
 * Colyseus on the hub's HTTP server. No extra port.
 * Matchmaking is /play/realtime/matchmake/..., which the dev proxy already forwards with /play.
 */
export async function attachMultiplayer(app: FastifyInstance) {
  transport ??= new WebSocketTransport({
    noServer: true,
    pingInterval: 0,
    pingMaxRetries: 0,
    maxPayload: 4 * 1024,
  });
  ready ??= boot(transport);
  await ready;
  transport.attachToServer(app.server, { filter: (req) => isColyseusUpgrade(req.url) });
  setTransport(transport);

  app.post<{ Params: { method: string; roomName: string }; Body: Record<string, unknown> }>(
    `${REALTIME_PREFIX}/matchmake/:method/:roomName`,
    { bodyLimit: 4096 },
    async (req, reply) => {
      const method = req.params.method;
      const roomName = req.params.roomName;
      // joinOrCreate is keyed by the hub room code, so one table cannot spawn two rooms. create is refused.
      if (method !== "joinOrCreate" && method !== "reconnect") return reply.code(404).send({ error: "invalid method" });
      if (!/^[a-zA-Z0-9_-]{1,40}$/.test(roomName)) return reply.code(400).send({ error: "bad room" });
      const cookie = typeof req.headers.cookie === "string" ? req.headers.cookie : undefined;
      const who = sessionFromCookieHeader(cookie)?.discordId ?? "anon";
      if (!allowMessage(`mm:${who}`, 20, 10_000)) return reply.code(429).send({ error: "slow down" });
      try {
        const headers: Record<string, string | undefined> = {};
        for (const [key, value] of Object.entries(req.headers)) {
          headers[key] = Array.isArray(value) ? value.join(", ") : value;
        }
        const context = createAuthContext({ headers, req: req.raw });
        const result = await matchMaker.controller.invokeMethod(method, roomName, req.body ?? {}, context);
        return result;
      } catch (err) {
        const code = typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 500;
        const status = code >= 400 && code <= 499 ? code : 400;
        const message = err instanceof Error ? err.message : "matchmake failed";
        return reply.code(status).send({ code, error: message });
      }
    },
  );

  app.post<{ Params: { game: string; code: string } }>(`${"/api/play"}/:game/table/:code/start`, async (req, reply) => {
    const row = sessionFromRequest(req);
    if (!row) return reply.code(401).send({ error: "auth" });
    const blocked = blockedList(row);
    if (blocked?.length) return reply.code(403).send({ error: "blocked", reasons: blocked });
    const user = getPlayUser(row.discordId) ?? upsertPlayUser({ id: row.discordId, username: row.username, avatar: row.avatar, globalName: row.username });
    const open = tableOpener(req.params.game);
    if (!open) return reply.code(404).send({ error: "no_table" });
    const result = open(String(req.params.code || ""), user);
    if ("error" in result) return reply.code(result.status).send(result);
    return result;
  });
}
