import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import Fastify from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { registerAuthRoutes } from "./auth.ts";
import type { Bot } from "./bot.ts";
import { config, ROOT } from "./config.ts";
import { attachMultiplayer } from "./multiplayer/attach.ts";
import { attachRealtime } from "./platform/realtime.ts";
import { listModules } from "./platform/registry.ts";
import { registerPlayRoutes } from "./platform/routes.ts";
import type { ProcessManager } from "./processes.ts";
import { registerRoutes } from "./routes.ts";

/** The hub's HTTP server: dashboard API, game webhooks, and the built dashboard. */
export async function buildApp(bot: Bot, servers: ProcessManager) {
  const app = Fastify({ logger: { level: "warn" }, trustProxy: config.trustProxy });
  await app.register(fastifyCookie);
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "SAMEORIGIN");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("X-DNS-Prefetch-Control", "off");
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (config.secureCookies) reply.header("Strict-Transport-Security", "max-age=15552000");
  });

  registerAuthRoutes(app);
  registerRoutes(app, bot, servers);
  await registerPlayRoutes(app);
  app.get("/api/health", async () => ({ ok: true, bot: bot.ready() }));
  await app.register(fastifyStatic, { root: resolve(ROOT, "src/platform/public"), prefix: "/platform/", decorateReply: false });
  await app.register(fastifyStatic, { root: resolve(ROOT, "games/duck-race/game"), prefix: "/ducks/game/", decorateReply: false });
  for (const loaded of listModules()) {
    const assets = resolve(loaded.dir, "public");
    if (existsSync(assets)) {
      await app.register(fastifyStatic, {
        root: assets,
        prefix: `/play/${loaded.game.manifest.id}/assets/`,
        decorateReply: false,
      });
    }
  }
  attachRealtime(app);
  await attachMultiplayer(app);
  const stageDir = resolve(ROOT, "dist/stage");
  if (existsSync(stageDir)) {
    await app.register(fastifyStatic, { root: stageDir, prefix: "/play/stage/", decorateReply: false });
  }

  // Serve the built dashboard. Unknown non-API paths get index.html so client-side routes work.
  const hasBuild = existsSync(join(config.distDir, "index.html"));
  if (hasBuild) {
    await app.register(fastifyStatic, { root: config.distDir });
    app.setNotFoundHandler((req, reply) => {
      const path = req.url.split("?")[0] ?? "";
      if (path.startsWith("/api/") || path.startsWith("/auth/") || path.startsWith("/play") || path.startsWith("/ducks") || path.startsWith("/platform"))
        return reply.code(404).send({ error: "not_found" });
      if (req.method === "GET") return reply.sendFile("index.html");
      return reply.code(404).send({ error: "not_found" });
    });
  } else {
    app.get("/", async (_req, reply) =>
      reply.type("text/html").send("<p>No dashboard build found. Run <code>npm run build</code>, or use <code>npm run dev</code>.</p>"),
    );
  }
  return { app, hasBuild };
}
