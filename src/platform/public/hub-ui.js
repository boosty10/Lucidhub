let csrf = "";
let resolved = null;

export async function context() {
  if (resolved) return resolved;
  const cfg = await fetch("/api/play/config").then((r) => r.json());
  const path = location.pathname;
  const games = cfg.games || [];
  const ranked = [...games].sort((a, b) => Math.max(b.path.length, ...(b.aliases || []).map((p) => p.length)) - Math.max(a.path.length, ...(a.aliases || []).map((p) => p.length)));
  let game = null;
  let prefix = "/play";
  for (const candidate of ranked) {
    const paths = [candidate.path, ...(candidate.aliases || [])].sort((a, b) => b.length - a.length);
    for (const item of paths) {
      if (path === item || path.startsWith(item + "/")) {
        game = candidate;
        prefix = item;
        break;
      }
    }
    if (game) break;
  }
  if (!game) game = games.find((item) => item.id === "duck-race") || games[0] || null;
  if (game && prefix === "/play") prefix = game.path;
  resolved = { cfg, game, prefix };
  return resolved;
}

export async function getCsrf() {
  if (csrf) return csrf;
  const r = await fetch("/api/play/csrf");
  if (!r.ok) return "";
  const data = await r.json();
  csrf = data.csrf || "";
  return csrf;
}

export async function api(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers["Content-Type"] && typeof opts.body === "string") headers["Content-Type"] = "application/json";
  if (opts.method && opts.method !== "GET" && opts.method !== "HEAD") headers["X-CSRF-Token"] = await getCsrf();
  const res = await fetch(url, { ...opts, headers, credentials: "same-origin" });
  if (res.status === 401 && !opts.allow401) {
    const ctx = await context();
    location.href = ctx.prefix || "/play";
  }
  return res;
}

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

export function header(me, active, ctx) {
  const prefix = ctx.prefix;
  const staff = me && (me.isStaff || me.role && me.role !== "player");
  const home = ctx.game?.homeLabel || "Play";
  const admin = staff ? `<a href="${prefix}/admin"${active === "admin" ? ' class="active"' : ""}>Admin</a>` : "";
  const hub = me && me.isHubAdmin ? `<a href="/">Dashboard</a>` : "";
  return `<div class="brand lucid-mark"><a href="/play">Lucid<b>Hub</b></a><span class="brand-div">/</span><a href="${prefix}">${escapeHtml(ctx.game?.name || "Play")}</a></div>
    <nav>
      <a href="${prefix}"${active === "duck" || active === "home" ? ' class="active"' : ""}>${escapeHtml(home)}</a>
      <a href="${prefix}/lobby"${active === "lobby" ? ' class="active"' : ""}>Lobby</a>
      <a href="/play"${active === "games" ? ' class="active"' : ""}>Games</a>
      <a href="/play/profile"${active === "profile" ? ' class="active"' : ""}>Profile</a>
      ${admin}
      ${hub}
      ${me ? `<span class="who"><img src="${escapeHtml(me.avatar)}" alt="">${escapeHtml(me.displayName)}</span>
        <button type="button" class="link" id="logout">Sign out</button>` : ""}
    </nav>`;
}

export async function bindLogout() {
  const btn = document.getElementById("logout");
  if (!btn) return;
  btn.onclick = async () => {
    await api("/auth/logout", { method: "POST", body: "{}" });
    location.href = "/play";
  };
}

export function connectLobby(gameId, onEvent) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/play/ws?game=${encodeURIComponent(gameId)}`);
  ws.onmessage = (ev) => {
    try {
      onEvent(JSON.parse(ev.data));
    } catch {
      /* ignore malformed frames */
    }
  };
  return ws;
}
