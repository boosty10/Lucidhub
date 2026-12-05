import { config, discordLoginConfigured } from "../config.ts";
import { formatCount, formatDay, formatWhen, type HubEventCard, type HubGame, type HubHome } from "./hub-data.ts";

export type HubView =
  | "lobby"
  | "games"
  | "events"
  | "tournaments"
  | "giveaways"
  | "leaderboards"
  | "notifications"
  | "profile"
  | "partners";

const TITLES: Record<HubView, string> = {
  lobby: "Lobby",
  games: "All Games",
  events: "Live Events",
  tournaments: "Tournaments",
  giveaways: "Giveaways",
  leaderboards: "Leaderboards",
  notifications: "Notifications",
  profile: "My Profile",
  partners: "Partners",
};

const ART: Record<HubGame["art"], string> = {
  duck: "/platform/art/duck.jpg",
  cards: "/platform/art/cards.jpg",
  wheel: "/platform/art/wheel.jpg",
  generic: "/platform/art/cards.jpg",
};

const BADGE: Record<HubGame["badge"], string> = {
  live: "Live",
  open: "Open",
  waiting: "Waiting for Host",
};

function esc(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}

function ico(name: string) {
  const paths: Record<string, string> = {
    home: `<path d="M4 11 12 4l8 7"/><path d="M6 10v9h12v-9"/>`,
    grid: `<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>`,
    cal: `<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/>`,
    trophy: `<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H5a3 3 0 0 0 3 3M16 6h3a3 3 0 0 1-3 3M12 13v3M9 20h6"/>`,
    gift: `<rect x="4" y="10" width="16" height="10" rx="1"/><path d="M4 10h16M12 10v10M12 10c-2-4-6-4-6-1s4 1 6 1zM12 10c2-4 6-4 6-1s-4 1-6 1z"/>`,
    bell: `<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2H4.5L6 16z"/><path d="M10 19a2 2 0 0 0 4 0"/>`,
    user: `<circle cx="12" cy="8" r="3"/><path d="M5 19c1.5-3 3.8-4.5 7-4.5S17.5 16 19 19"/>`,
    users: `<circle cx="9" cy="9" r="3"/><circle cx="16" cy="10" r="2"/><path d="M4 19c1-3 2.8-4 5-4s4 1 5 4M14 15c2 0 3.5.7 4.5 3"/>`,
    discord: `<path d="M8 9c2-1 4-1.2 4-1.2S14 8 16 9c2 3 2 7 2 7l-2.2-.6-.8-1.4c-1 .4-2.2.6-3 .6s-2-.2-3-.6l-.8 1.4L6 16s0-4 2-7z"/><path d="M10 13h.1M14 13h.1"/>`,
    gamepad: `<rect x="3" y="8" width="18" height="9" rx="4"/><path d="M8 11v4M6 13h4M15 12h.1M17 14h.1"/>`,
  };
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${paths[name] ?? ""}</svg>`;
}

function crown() {
  return `<svg class="crown" viewBox="0 0 64 48" aria-hidden="true"><path d="M8 38 14 16l12 12L32 8l6 20 12-12 6 22H8z"/><rect x="10" y="38" width="44" height="6" rx="2"/></svg>`;
}

function wordmark() {
  return `<a class="wordmark" href="/play">${crown()}<span class="wm"><span class="wm-name">JFLO</span><span class="wm-sub">GAMES</span></span></a>`;
}

function notifyButton(data: HubHome, off: string, on: string) {
  const enabled = data.me.notify;
  return `<button type="button" class="btn solid" data-notify="${enabled ? "on" : "off"}" data-off="${esc(off)}" data-on="${esc(on)}">${enabled ? on : off}</button>`;
}

function gameCard(game: HubGame, action = "View Game", showBadge = true) {
  const external = game.href.startsWith("http");
  const badge = showBadge ? `<span class="badge badge-${game.badge}">${BADGE[game.badge]}</span>` : "";
  return `<a class="gcard" href="${esc(game.href)}"${external ? ` target="_blank" rel="noreferrer"` : ""}>
    <div class="gcard-art"><img src="${ART[game.art]}" alt="" width="640" height="360">${badge}</div>
    <div class="gcard-body"><h3>${esc(game.name)}</h3><p>${esc(game.description)}</p><span class="gcard-go">${esc(action)}</span></div>
  </a>`;
}

function eventItem(event: HubEventCard) {
  const label = event.status === "running" ? "Live" : "Registration open";
  return `<li class="event-row">
    <span class="event-mark">${ico("cal")}</span>
    <span><strong>${esc(event.name)}</strong><span class="hint">${esc(event.gameName)} · ${esc(formatWhen(event.startTime))}</span></span>
    <span class="pill">${label} · ${formatCount(event.entrants)}</span>
  </li>`;
}

function registerLink(event: HubEventCard) {
  if (event.href) return `<a class="btn solid" href="${esc(event.href)}" target="_blank" rel="noreferrer">Register for Event</a>`;
  if (event.gameHref) return `<a class="btn solid" href="${esc(event.gameHref)}">Open game</a>`;
  return "";
}

function stat(icon: string, label: string, value: number) {
  return `<article class="stat"><span class="stat-ico">${ico(icon)}</span><span><b>${formatCount(value)}</b><small>${label}</small></span></article>`;
}

function empty(title: string, hint: string) {
  return `<div class="empty"><p>${title}</p><p class="hint">${hint}</p></div>`;
}

function livePanel(data: HubHome) {
  const body = data.live.length
    ? `<ul class="stack">${data.live.map((item) => `<li><a href="${esc(item.href)}"><strong>${esc(item.title)}</strong><span>${esc(item.detail)}</span></a></li>`).join("")}</ul>`
    : `${empty("No active games right now.", "Waiting for the next JFLO host to open a game.")}${notifyButton(data, "Notify me when a game opens", "You're on the list")}`;
  return `<section class="panel"><h2 class="panel-title"><i class="live-dot"></i> Live Now</h2>${body}</section>`;
}

function upcomingPanel(data: HubHome) {
  const body = data.upcoming.length ? `<ul class="stack">${data.upcoming.map(eventItem).join("")}</ul>` : empty("No upcoming events.", "Scheduled nights will show up here.");
  return `<section class="panel"><h2 class="panel-title">${ico("cal")} Upcoming Events</h2>${body}</section>`;
}

function gameGrid(games: HubGame[], action?: string) {
  if (!games.length) return empty("No games are listed yet.", "A host adds games from the hub. Nothing is public right now.");
  return `<div class="gcards">${games.map((game) => gameCard(game, action)).join("")}</div>`;
}

function lobby(data: HubHome) {
  return `<section class="hero">
      <div class="hero-copy">
        <p class="kicker">Welcome to the JFLO experience</p>
        <h1>PLAY. COMPETE.<br><em>WIN TOGETHER.</em></h1>
        <p>One community. Endless entertainment.<br>Your home for exclusive game nights and live events.</p>
        <div class="hero-actions"><a class="btn solid" href="/play/games">${ico("gamepad")} Explore Games</a><a class="btn ghost" href="/play/events">${ico("cal")} Upcoming Events</a></div>
      </div>
      <div class="hero-art">
        <img src="/platform/art/hero.jpg" alt="" width="1280" height="720" fetchpriority="high">
        <div class="lockup" aria-hidden="true"><span>JFLO</span><small>GAMES</small></div>
      </div>
    </section>
    <section class="stats">${stat("grid", "Games Available", data.stats.gamesAvailable)}${stat("bell", "Active Rooms", data.stats.activeRooms)}${stat("users", "Your Entries", data.stats.yourEntries)}${stat("trophy", "Tournaments", data.stats.tournaments)}</section>
    <div class="duo">${livePanel(data)}${upcomingPanel(data)}</div>
    <div class="section-head"><h2>${ico("gamepad")} Game Rooms</h2><a href="/play/games">View All Games</a></div>
    ${gameGrid(data.games)}
    <section class="announce">${crown()}<div><strong>Community announcements</strong><p>No announcements yet.</p></div></section>`;
}

function gamesPage(data: HubHome, q: string) {
  const body = data.games.length
    ? gameGrid(data.games)
    : q
      ? empty("No games match that search.", "Try a shorter name, or clear the search.")
      : empty("No games are listed yet.", "Duck Race shows up here once the hub is hosting it.");
  return `${heading("All", "games", "Every game on the hub, with a seat when a host opens one.")}${body}`;
}

function eventsPage(data: HubHome) {
  const feature = data.featured
    ? `<div class="feature-copy"><p class="kicker">Next event</p><h2>${esc(data.featured.name)}</h2><p class="meta">${esc(formatWhen(data.featured.startTime))} · ${formatCount(data.featured.entrants)} registered</p><p>${esc(data.featured.gameName)}</p><div class="hero-actions">${registerLink(data.featured)}<a class="btn ghost" href="#ev-${esc(data.featured.id)}">View Details</a></div></div>`
    : `<div class="feature-copy"><p class="kicker">Next event</p><h2>No event scheduled</h2><p>When a host puts a night on the calendar, it shows up here with a real registration link.</p><a class="btn solid" href="/play">Back to the lobby</a></div>`;
  const side = data.upcoming.length
    ? `<ul class="stack">${data.upcoming.map(eventItem).join("")}</ul>`
    : empty("Nothing on the calendar.", "Upcoming events from connected games land here.");
  const details = data.featured
    ? `<section class="panel detail" id="ev-${esc(data.featured.id)}"><h2>Event details</h2><p><strong>${esc(data.featured.name)}</strong></p><p class="hint">${esc(data.featured.gameName)} · ${esc(data.featured.status)} · ${esc(formatWhen(data.featured.startTime))}</p><p class="hint">${formatCount(data.featured.entrants)} registered${data.featured.maxPlayers ? ` · ${formatCount(data.featured.maxPlayers)} seats` : ""}.</p></section>`
    : "";
  return `${heading("Live", "events", "Discover community game nights and hosted competitions.")}
    <div class="duo feature-row"><section class="feature">${feature}<div class="hero-art"><img src="/platform/art/hero.jpg" alt="" width="960" height="540"></div></section><aside class="panel"><h2 class="panel-title">${ico("cal")} Upcoming events</h2>${side}</aside></div>
    <section class="remind"><div><strong>Event reminders</strong><p>Get notified when events go live, registration opens, and game nights are starting.</p></div>${notifyButton(data, "Enable Event Reminders", "Reminders on")}</section>
    ${details}
    <div class="section-head"><h2>${ico("gamepad")} Event rooms</h2></div>
    ${data.games.length ? `<div class="gcards">${data.games.map((game) => gameCard(game, game.badge === "waiting" ? "View game" : "View event")).join("")}</div>` : empty("No event rooms yet.", "Games appear here when the hub is hosting them.")}`;
}

function tournamentsPage(data: HubHome) {
  const upcoming = data.upcoming.length ? `<ul class="stack">${data.upcoming.map(eventItem).join("")}</ul>` : empty("No tournaments scheduled.", "A tournament shows up when a host starts one or a connected game schedules it.");
  const past = data.pastTournaments.length
    ? `<ul class="stack">${data.pastTournaments
        .map(
          (row) =>
            `<li><a href="${esc(row.href)}"><strong>${esc(row.title)}</strong><span>${esc(row.game)} · ${esc(formatDay(row.at))}${row.champion ? ` · ${esc(row.champion)}` : ""}</span></a></li>`,
        )
        .join("")}</ul>`
    : empty("No finished tournaments yet.", "Results land here after a hosted tournament race.");
  return `${heading("Tournament", "nights", "Scheduled competitions and finished hosted races.")}<div class="duo"><section class="panel"><h2 class="panel-title">Coming up</h2>${upcoming}</section><section class="panel"><h2 class="panel-title">Recent results</h2>${past}</section></div>`;
}

function giveawaysPage(data: HubHome) {
  const grid = data.games.length
    ? `<div class="gcards">${data.games.map((game) => gameCard(game, "No entry open", false)).join("")}</div>`
    : empty("No games to attach a giveaway to.", "Games show up here once the hub is hosting them.");
  return `${heading("Giveaway", "center", "Enter community giveaways, win prizes, and see upcoming hosted draws.")}
    <section class="feature giveaway-feature"><div class="feature-copy"><p class="kicker">Featured giveaway</p><h2>No community draw is open</h2><p>When a host opens a draw, it will show up here. Nothing is live right now.</p></div><div class="hero-art"><img src="/platform/art/gift.jpg" alt="" width="960" height="540"></div></section>
    <div class="section-head"><h2>${ico("gamepad")} Giveaway games</h2></div>
    <p class="lede">No game has an open entry.</p>
    ${grid}`;
}

function leaderboardsPage(data: HubHome, q = "") {
  const rows = data.board.rows
    .map((row) => {
      const medal = row.rank <= 3 ? `m${row.rank}` : "mn";
      const mark = row.rank <= 3 ? `#${row.rank}` : String(row.rank);
      return `<article class="board-row" data-rank="${row.rank}"><span class="medal ${medal}">${mark}</span><img src="${esc(row.avatar)}" alt="" width="36" height="36"><strong>${esc(row.name)}</strong><span class="pts">${formatCount(row.points)} pts</span></article>`;
    })
    .join("");
  const more =
    data.board.offset + data.board.rows.length < data.board.total
      ? `<button type="button" class="btn ghost more" id="boardMore" data-offset="${data.board.offset + data.board.rows.length}" data-q="${esc(q)}">Show more</button>`
      : "";
  const list = rows
    ? `<div id="boardRows">${rows}</div>${more}`
    : empty("No ranked players yet.", "Finish a tournament race to land on the board. Casual rooms stay off this list.");
  const you = data.board.you
    ? `<p class="rank-big">#${formatCount(data.board.you.rank)}</p><p>${formatCount(data.board.you.points)} pts · ${formatCount(data.board.you.wins)} win${data.board.you.wins === 1 ? "" : "s"}</p>`
    : `<p class="rank-big">Not yet ranked</p><p class="hint">Join a game to start earning points!</p><a class="btn solid" href="/play/games">${ico("gamepad")} Explore Games</a>`;
  return `<header class="fame">
      <div><p class="crumb">Lobby / Leaderboards</p><h1>Hall of <em>fame</em></h1><p>Rankings, achievements and community champions.</p></div>
      <img src="/platform/art/trophy.jpg" alt="" width="280" height="280">
    </header>
    <div class="duo fame-grid">
      <section class="panel"><h2 class="panel-title">${ico("trophy")} Season leaderboard</h2><p class="hint">100 points for a tournament win and 10 for every race you finish.</p>${list}</section>
      <aside class="stack-aside">
        <section class="panel"><h2 class="panel-title">Season stats</h2><div class="season">${stat("users", "Players", data.board.players)}${stat("trophy", "Total Points", data.board.totalPoints)}${stat("grid", "Ranked", data.board.ranked)}</div></section>
        <section class="panel rank-card"><h2 class="panel-title">Your ranking</h2>${you}</section>
      </aside>
    </div>`;
}

function notificationsPage(data: HubHome) {
  const list = data.notifications.length
    ? `<ul class="stack">${data.notifications.map((item) => `<li><a href="${esc(item.href)}"><strong>${esc(item.text)}</strong><span>Open</span></a></li>`).join("")}</ul>`
    : empty("You're all caught up.", "Turn on alerts from the lobby and this list fills in when a host opens a game.");
  return `${heading("Your", "alerts", "Reminders you asked for. Nothing here is guessed.")}<section class="panel">${list}<div class="hero-actions">${notifyButton(data, "Notify me when a game opens", "You're on the list")}</div></section>`;
}

function profilePage(data: HubHome) {
  const note = config.devFakeLogin ? "Preview account" : "Signed in with Discord";
  const discord = discordLoginConfigured ? "" : " · Discord integration not connected";
  const achievements = data.profile.achievements.length
    ? `<ul class="stack">${data.profile.achievements.map((item) => `<li><strong>${esc(item.name)}</strong><span>${esc(item.detail)}</span></li>`).join("")}</ul>`
    : empty("No achievements yet.", "Play in events and tournaments to earn JFLO achievements.");
  const history = data.profile.history.length
    ? `<table class="history"><thead><tr><th>Date</th><th>Game</th><th>Result</th></tr></thead><tbody>${data.profile.history
        .map((row) => `<tr><td>${esc(formatDay(row.at))}</td><td>${esc(row.game)}</td><td>${esc(row.result)}</td></tr>`)
        .join("")}</tbody></table>`
    : empty("No game history yet.", "Join a game when a host opens a session.");
  return `<header class="profile-head"><p class="kicker">JFLO community</p><h1>My <em>profile</em></h1><p>Your JFLO identity and gaming history.</p></header>
    <section class="panel profile-card">
      <div class="avatar-ring"><img src="${esc(data.me.avatar)}" alt="" width="96" height="96">${crown()}</div>
      <div class="profile-id"><h2 id="profileName">${esc(data.me.displayName)}</h2><p class="hint">${note}${discord}</p>
        <form id="nameForm" class="name-form"><label>Display name <input id="displayName" name="displayName" maxlength="24" value="${esc(data.me.displayName)}" autocomplete="nickname"></label><button class="btn solid" type="submit">Save display name</button></form>
        <p id="nameStatus" class="hint" role="status"></p>
      </div>
    </section>
    <section class="stats profile-stats">${stat("trophy", "Wins", data.profile.wins)}${stat("users", "Entries", data.profile.entries)}${stat("gift", "Achievements", data.profile.achievements.length)}</section>
    <div class="duo"><section class="panel"><h2 class="panel-title">${ico("gamepad")} Game history</h2>${history}</section><section class="panel"><h2 class="panel-title">${ico("trophy")} Achievements</h2>${achievements}</section></div>`;
}

function partnersPage() {
  return `${heading("Community", "partners", "Studios and communities that play here.")}${empty("No partners listed yet.", "This page stays empty until a partnership is added on the hub.")}`;
}

function heading(lead: string, accent: string, sub: string) {
  return `<header class="page-head"><h1>${lead} <em>${accent}</em></h1><p>${sub}</p></header>`;
}

function navLink(href: string, id: string, label: string, icon: string, active: HubView, extra = "") {
  const on = active === id;
  return `<a href="${href}"${on ? ` aria-current="page"` : ""}>${ico(icon)}<span>${label}</span>${extra}</a>`;
}

function shell(page: HubView, data: HubHome, q: string, main: string) {
  const count = data.notifications.length;
  const badge = count ? `<span class="count">${count > 9 ? "9+" : String(count)}</span>` : "";
  const discover: [HubView, string, string, string][] = [
    ["lobby", "/play", "Lobby", "home"],
    ["games", "/play/games", "All Games", "grid"],
    ["events", "/play/events", "Live Events", "cal"],
    ["tournaments", "/play/tournaments", "Tournaments", "trophy"],
    ["giveaways", "/play/giveaways", "Giveaways", "gift"],
  ];
  const community: [HubView, string, string, string][] = [
    ["leaderboards", "/play/leaderboards", "Leaderboards", "trophy"],
    ["notifications", "/play/notifications", "Notifications", "bell"],
    ["profile", "/play/profile", "My Profile", "user"],
    ["partners", "/play/partners", "Partners", "users"],
  ];
  const management = [
    data.links.host ? `<a href="${esc(data.links.host)}">${ico("grid")}<span>Host Dashboard</span></a>` : "",
    data.links.admin ? `<a href="/">${ico("users")}<span>Admin Dashboard</span></a>` : "",
  ].filter(Boolean);
  const searchAction = page === "events" ? "/play/events" : page === "tournaments" ? "/play/tournaments" : page === "leaderboards" ? "/play/leaderboards" : "/play/games";
  return `<div class="topbar">
      <button type="button" class="nav-toggle" id="navToggle" aria-expanded="false" aria-controls="nav"><span class="sr">Menu</span></button>
      ${wordmark()}
      <form class="search" action="${searchAction}" method="get" role="search"><input name="q" value="${esc(q)}" placeholder="Search games, events, or community..." aria-label="Search"></form>
      <div class="top-actions">
        <a class="icon-btn" href="/play/notifications" aria-label="Notifications${count ? `, ${count} new` : ""}">${ico("bell")}${badge}</a>
        <a class="discord-btn" href="https://discord.com" target="_blank" rel="noreferrer">${ico("discord")}<span>Join Discord</span></a>
        <div class="user">
          <button type="button" id="userBtn" aria-haspopup="menu" aria-expanded="false"><img src="${esc(data.me.avatar)}" alt="" width="28" height="28"><span id="userLabel">${esc(data.me.displayName)}</span></button>
          <div id="userMenu" class="menu" hidden role="menu">
            <a href="/play/profile" role="menuitem">My profile</a>
            ${data.links.host ? `<a href="${esc(data.links.host)}" role="menuitem">Host Dashboard</a>` : ""}
            ${data.links.admin ? `<a href="/" role="menuitem">Admin Dashboard</a>` : ""}
            <button type="button" id="logout" role="menuitem">Sign out</button>
          </div>
        </div>
      </div>
    </div>
    <div id="scrim" class="scrim"></div>
    <div class="shell">
      <aside class="sidebar" id="nav">
        <p class="nav-label">Discover</p>
        <nav aria-label="Discover">${discover.map(([id, href, label, icon]) => navLink(href, id, label, icon, page)).join("")}</nav>
        <p class="nav-label">Community</p>
        <nav aria-label="Community">${community
          .map(([id, href, label, icon]) => navLink(href, id, label, icon, page, id === "notifications" ? badge : ""))
          .join("")}<a href="https://discord.com" target="_blank" rel="noreferrer">${ico("discord")}<span>Discord</span></a></nav>
        ${management.length ? `<p class="nav-label">Management</p><nav aria-label="Management">${management.join("")}</nav>` : ""}
      </aside>
      <main class="main"><div class="main-inner">${main}</div></main>
    </div>`;
}

const BODIES: Record<HubView, (data: HubHome, q: string) => string> = {
  lobby,
  games: gamesPage,
  events: (data) => eventsPage(data),
  tournaments: (data) => tournamentsPage(data),
  giveaways: (data) => giveawaysPage(data),
  leaderboards: (data, q) => leaderboardsPage(data, q),
  notifications: (data) => notificationsPage(data),
  profile: (data) => profilePage(data),
  partners: () => partnersPage(),
};

export function renderHub(page: HubView, data: HubHome, q = "") {
  const body = shell(page, data, q, BODIES[page](data, q));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>${TITLES[page]} — JFLO Games</title><link rel="stylesheet" href="/platform/hub.css"></head><body>${body}<script type="module" src="/platform/hub.js"></script></body></html>`;
}

export function renderHubLogin(opts: { message: string; next: string; dev: boolean; discordOff: boolean; lede: string }) {
  const next = encodeURIComponent(opts.next);
  const dev = opts.dev
    ? `<p class="dev-box">Local preview: <a href="/auth/dev?id=1001&amp;next=${next}">Host</a> · <a href="/auth/dev?id=1002&amp;next=${next}">Maya</a> · <a href="/auth/dev?id=1003&amp;next=${next}">Rico</a></p>`
    : "";
  const discord = `<a id="discord" class="btn discord" href="/auth/discord?next=${next}"${opts.discordOff ? ` aria-disabled="true"` : ""}>${ico("discord")}<span>Sign in with Discord</span></a>`;
  const hint = opts.discordOff ? `<p class="hint">Discord login is not configured yet. A host can still use the local preview below.</p>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>Sign in — JFLO Games</title><link rel="stylesheet" href="/platform/hub.css"></head><body class="login-body"><div class="login-glow"></div><header class="topbar">${wordmark()}</header><main class="login-main"><section class="login-card"><p class="kicker">JFLO Games</p><h1>Play. Compete. <em>Win together.</em></h1><p>${esc(opts.lede)}</p>${opts.message ? `<p class="error">${esc(opts.message)}</p>` : ""}${discord}${hint}${dev}</section></main></body></html>`;
}
