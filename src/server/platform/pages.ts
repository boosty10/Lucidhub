import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { FastifyReply } from "fastify";
import { config, discordLoginConfigured, ROOT } from "../config.ts";
import { getModule, listModules, moduleDir, publicPath } from "./registry.ts";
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

function page(title: string, body: string, _theme: "duck" | "lucid") {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/platform/theme.css"><link rel="stylesheet" href="/platform/play.css"></head><body>${body}</body></html>`;
}

export function renderLogin(opts: { error?: string; next: string; theme: "duck" | "lucid"; title?: string; lede?: string }) {
  const message = opts.error ? ERRORS[opts.error] || "Something went wrong signing in." : "";
  const next = encodeURIComponent(opts.next);
  const dev = config.devFakeLogin
    ? `<p class="dev-box">Local preview: <a href="/auth/dev?id=1001&next=${next}">Host</a> · <a href="/auth/dev?id=1002&next=${next}">Maya</a> · <a href="/auth/dev?id=1003&next=${next}">Rico</a></p>`
    : "";
  const discord = discordLoginConfigured
    ? `<a id="discord" class="discord" href="/auth/discord?next=${next}"><span aria-hidden="true">🎮</span><span>Sign in with Discord</span><b>↗</b></a>`
    : `<a id="discord" class="discord" href="/auth/discord?next=${next}" aria-disabled="true"><span aria-hidden="true">🎮</span><span>Sign in with Discord</span><b>↗</b></a><p class="hint">Discord login is not configured yet. A host can still use the local preview below.</p>`;
  const body = `<div class="orb one"></div><div class="orb two"></div><div class="watermark">DUCK</div>
    <header class="topbar"><a class="brand" href="/play"><span class="crown">♛</span><span>Duck <b>Race</b></span></a><div class="bar-right"><a class="join" href="https://discord.com" target="_blank" rel="noreferrer">JOIN DISCORD ↗</a></div></header>
    <main class="login-page"><span class="float-duck left" aria-hidden="true">🦆</span><span class="float-duck right" aria-hidden="true">🦆</span>
    <section class="panel login-panel">
      <div class="kicker"><span></span> DUCK RACE TOURNAMENTS <span></span></div>
      <p class="kicker" style="justify-content:center">MORE THAN GAMES.</p>
      <h1>Play. Compete. <span>Win.</span></h1>
      <div class="kicker" style="justify-content:center">DUCK RACE</div>
      <p class="sub">${opts.lede ?? "Sign in with Discord to dress your duck, take a seat in the lobby, and race for the crown."}</p>
      <p id="err" class="error"${message ? "" : " hidden"}>${message}</p>
      ${discord}
      ${dev}
      <div class="kicker" style="justify-content:center;margin-top:16px"><i></i> TOURNAMENT READY <span style="letter-spacing:1px">DISCORD AUTHENTICATION</span></div>
    </section></main>`;
  return page(opts.title ?? "Duck Race", body, "duck");
}

export function renderDirectory() {
  const cards = listModules()
    .filter((loaded) => !loaded.game.manifest.skeleton || config.devFakeLogin)
    .map((loaded) => {
      const manifest = loaded.game.manifest;
      const path = publicPath(loaded.game);
      const note = manifest.skeleton ? "Skeleton" : `${manifest.minPlayers}–${manifest.maxPlayers} players`;
      return `<a class="card" href="${path}"><div class="icon">${manifest.icon}</div><h2>${escapeText(manifest.name)}</h2><p>${escapeText(manifest.description)}</p><div class="meta">${note}</div></a>`;
    })
    .join("");
  const body = `<div class="watermark">DUCK</div><header class="topbar"><a class="brand" href="/play"><span class="crown">♛</span> Duck <b>Race</b></a><nav><a href="/ducks/lobby">Lobby</a><a class="active" href="/play">Games</a><a href="/ducks">Play</a><a href="/ducks/leaderboard">Leaderboard</a><a href="/ducks/champions">Champions</a></nav><div class="bar-right"><a class="join" href="https://discord.com" target="_blank" rel="noreferrer">JOIN DISCORD ↗</a></div></header>
    <div class="wrap"><div class="kicker"><i></i> DUCK RACE HUB</div><h1>More than <span>games.</span></h1><p class="sub">One login. A live lobby. A shared-seed race. Pick a game and take a seat.</p><div class="cards">${cards || "<p>No games are listed yet.</p>"}</div></div>`;
  return page("Games — LucidHub", body, "lucid");
}

export function renderProfile() {
  const body = `<div class="wrap" id="profile"><header class="top" id="header"></header><h1>Profile</h1><p class="muted">One name on the hub. Each game keeps its own look.</p><form id="form" class="panel stack"><label>Display name <input id="displayName" maxlength="24"></label><button class="primary" type="submit">Save</button><p id="status" class="muted"></p></form><div id="looks"></div></div>
    <script type="module">
      import { api, escapeHtml, header, bindLogout, context } from "/platform/hub-ui.js";
      const ctx = await context();
      const me = await (await api("/api/play/me")).json();
      document.getElementById("header").innerHTML = header(me, "profile", { ...ctx, prefix: "/play", game: ctx.game });
      bindLogout();
      document.getElementById("displayName").value = me.displayName || "";
      const looks = document.getElementById("looks");
      looks.innerHTML = (me.games || []).map((game) => \`<section class="panel"><h2>\${escapeHtml(game.icon)} \${escapeHtml(game.name)}</h2><p class="muted">\${escapeHtml(game.summary || "No look saved yet.")}</p><p><a href="\${game.path}">Open</a></p></section>\`).join("");
      document.getElementById("form").onsubmit = async (e) => {
        e.preventDefault();
        const res = await api("/api/play/me", { method: "POST", body: JSON.stringify({ displayName: document.getElementById("displayName").value }) });
        document.getElementById("status").textContent = res.ok ? "Saved." : "Could not save.";
      };
    </script>`;
  return page("Profile — LucidHub", body, "lucid");
}

export function renderDenied(prefix: string) {
  const body = `<div class="wrap denied"><h1>Admin panel</h1><p>You don't have access to this page. Only the owner, admins and mods can open it.</p><p><a href="${prefix}/lobby">Back to the lobby</a></p></div>`;
  return page("Admin — denied", body, "duck");
}

export function renderGenericHome(game: GameModule) {
  const path = publicPath(game);
  const body = `<div class="wrap"><header class="top"><a class="brand" href="/play">Lucid<b>Hub</b></a><nav><a href="${path}">${escapeText(game.manifest.homeLabel || "Play")}</a><a href="${path}/lobby">Lobby</a><a href="/play">Games</a></nav></header>
    <h1>${game.manifest.icon} ${escapeText(game.manifest.name)}</h1>
    <p class="muted">${escapeText(game.manifest.description)}</p>
    <p><a class="primary" href="${path}/lobby">Enter lobby</a></p></div>`;
  return page(game.manifest.name, body, "lucid");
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
  return page(game.manifest.name + " lobby", body, "lucid");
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
  return page(game.manifest.name, body, "lucid");
}

function escapeText(value: string) {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}
