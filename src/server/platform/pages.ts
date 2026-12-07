import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { FastifyReply } from "fastify";
import { config, discordLoginConfigured, ROOT } from "../config.ts";
import { renderHubLogin } from "./hub-pages.ts";
import { getModule, moduleDir, publicPath } from "./registry.ts";
import type { GameModule } from "./types.ts";

const ERRORS: Record<string, string> = {
  ip: "Another Discord account already joined from your network. If you share a household, ask a member of staff to approve it. We never ban accounts.",
  device: "This device is already linked to another Discord account. Ask a member of staff if this is a shared computer.",
  age: "This Discord account is too new to join. Try again after it meets the minimum age.",
  email: "Your Discord email needs to be verified before you can join.",
  guild: "You need to be in the required Discord server to join.",
  guildage: "You have not been in the required Discord server long enough to join.",
  oauth: "Discord sign-in did not finish. Please try again.",
  rate: "Too many sign-in attempts. Wait a minute and try again.",
  csrf: "Your session expired. Refresh and try again.",
};

export function sendHtml(reply: FastifyReply, html: string, status = 200) {
  return reply.code(status).type("text/html; charset=utf-8").send(html);
}

export function modulePage(gameId: string, kind: "home" | "lobby" | "run"): string | null {
  const rel = getModule(gameId)?.pages?.[kind];
  const dir = moduleDir(gameId);
  if (!rel || !dir) return null;
  const file = resolve(dir, rel);
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8");
}

export function platformHtml(name: string) {
  return readFileSync(resolve(ROOT, "src/platform/public", name), "utf8");
}

function page(title: string, body: string, _theme: "duck" | "jflo") {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/platform/theme.css"><link rel="stylesheet" href="/platform/play.css"></head><body>${body}</body></html>`;
}

export function renderLogin(opts: { error?: string; next: string; theme: "duck" | "jflo"; title?: string; lede?: string }) {
  const message = opts.error ? ERRORS[opts.error] || "Something went wrong signing in." : "";
  return renderHubLogin({
    message,
    next: opts.next,
    dev: config.devFakeLogin,
    discordOff: !discordLoginConfigured,
    lede: opts.lede ?? "Sign in with Discord to dress your duck, take a seat in the lobby, and race for the crown.",
  });
}

export function renderDenied(prefix: string) {
  const body = `<div class="wrap denied"><h1>Admin panel</h1><p>You don't have access to this page. Only the owner, admins and mods can open it.</p><p><a href="${prefix}/lobby">Back to the lobby</a></p></div>`;
  return page("Admin — denied", body, "duck");
}

export function renderGenericHome(game: GameModule) {
  const path = publicPath(game);
  const body = `<div class="wrap"><header class="top"><a class="brand" href="/play">JFLO <b>GAMES</b></a><nav><a href="/play">Hub</a><a href="${path}">${escapeText(game.manifest.homeLabel || "Play")}</a><a href="${path}/lobby">Lobby</a></nav></header>
    <h1>${game.manifest.icon} ${escapeText(game.manifest.name)}</h1>
    <p class="muted">${escapeText(game.manifest.description)}</p>
    <p><a class="primary" href="${escapeText(game.manifest.externalUrl || `${path}/lobby`)}">${game.manifest.externalUrl ? "Open tournament site" : "Enter lobby"}</a></p></div>`;
  return page(game.manifest.name, body, "jflo");
}

export function renderGenericLobby(game: GameModule) {
  const path = publicPath(game);
  const body = `<div class="wrap"><header class="top" id="header"></header><h1>Lobby</h1><p class="muted" id="readyCount"></p><article class="you-card" id="youCard" hidden></article><div id="list"></div>
    <div class="actions"><button class="primary" id="readyBtn">Ready</button><button class="primary" id="startBtn" hidden>Start</button></div></div>
    <script type="module">
      import { api, escapeHtml, header, bindLogout, connectLobby, context } from "/platform/hub-ui.js";
      const ctx = await context();
      const base = "/api/play/" + ctx.game.id;
      const me = await (await api(base + "/me")).json();
      document.getElementById("header").innerHTML = header(me, "lobby", ctx);
      bindLogout();
      document.getElementById("startBtn").hidden = !me.isAdmin;
      async function load() {
        const data = await (await api(base + "/lobby?limit=80")).json();
        document.getElementById("readyCount").textContent = (data.readyCount || 0) + " / " + (data.total || 0) + " ready";
        const you = document.getElementById("youCard");
        you.hidden = !data.you;
        you.textContent = data.you ? "You · " + data.you.displayName : "";
        document.getElementById("list").innerHTML = (data.members || []).map((m) => \`<div class="lobby-row"><strong>\${escapeHtml(m.displayName)}</strong><span>\${m.ready ? "Ready" : "Not ready"}</span></div>\`).join("") || "<p class=\\"muted\\">The lobby is empty.</p>";
        document.getElementById("readyBtn").textContent = data.you?.ready ? "Unready" : "Ready";
        document.getElementById("readyBtn").onclick = async () => { await api(base + "/lobby/ready", { method: "POST", body: JSON.stringify({ ready: !data.you?.ready }) }); load(); };
      }
      document.getElementById("startBtn").onclick = async () => {
        const res = await api(base + "/lobby/start", { method: "POST", body: "{}" });
        const data = await res.json();
        if (data.id) location.href = ctx.prefix + "/run/" + data.id;
      };
      connectLobby(ctx.game.id, () => load());
      load();
    </script>`;
  return page(game.manifest.name + " lobby", body, "jflo");
}

export function renderGenericRun(game: GameModule) {
  const path = publicPath(game);
  const body = `<div class="wrap"><p><a href="${path}/lobby">‹ Lobby</a></p><h1 id="title">${escapeText(game.manifest.name)}</h1><p class="muted">Shared seed</p><p id="seed"></p><ol id="names"></ol>
    <script type="module">
      import { api, escapeHtml, context } from "/platform/hub-ui.js";
      const ctx = await context();
      const id = location.pathname.split("/").filter(Boolean).pop();
      const run = await (await api("/api/play/" + ctx.game.id + "/run/" + id)).json();
      document.getElementById("title").textContent = run.title || ctx.game.name;
      document.getElementById("seed").innerHTML = "Seed <code>" + escapeHtml(run.seed) + "</code>";
      document.getElementById("names").innerHTML = (run.names || []).map((name) => "<li>" + escapeHtml(name) + "</li>").join("");
    </script></div>`;
  return page(game.manifest.name, body, "jflo");
}

function escapeText(value: string) {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}
