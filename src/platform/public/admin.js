import { header, bindLogout, api, escapeHtml, context } from "/platform/hub-ui.js";

const ctx = await context();
const game = ctx.game;
const base = "/api/play/" + game.id;
const me = await (await api(base + "/me")).json();
if (!me || me.error) {
  location.href = ctx.prefix;
  throw new Error("auth");
}
if (!me.isStaff && !me.isAdmin) {
  location.href = ctx.prefix + "/admin";
  throw new Error("denied");
}
document.getElementById("header").innerHTML = header(me, "admin", ctx);
bindLogout();

const overview = await (await api(base + "/admin/overview")).json();
const caps = new Set(overview.caps || []);
document.getElementById("roleHint").textContent = `Signed in as ${me.role} for ${game.name}. Remove only takes someone out of this lobby. Nobody is banned or kicked from Discord.`;

const tabs = [
  ["race", "Race"],
  ["lobby", "Lobby"],
  ["players", "Players"],
  caps.has("settings") ? ["settings", "Settings"] : null,
  caps.has("history") ? ["results", "Results"] : null,
  ["staff", "Staff"],
  caps.has("security") ? ["security", "Security"] : null,
  caps.has("audit") ? ["audit", "Audit"] : null,
].filter(Boolean);

let tab = new URLSearchParams(location.search).get("tab") || "race";
if (!tabs.some((item) => item[0] === tab)) tab = tabs[0][0];
const tabBar = document.getElementById("tabs");
tabBar.innerHTML = tabs
  .map(([id, label]) => `<button type="button" class="tab${id === tab ? " active" : ""}" data-tab="${id}" role="tab">${label}${id === "security" && overview.flagsPending ? ` <span class="badge">${overview.flagsPending}</span>` : ""}</button>`)
  .join("");
tabBar.onclick = (e) => {
  const button = e.target.closest("[data-tab]");
  if (!button) return;
  tab = button.dataset.tab;
  history.replaceState(null, "", location.pathname + "?tab=" + tab);
  [...tabBar.children].forEach((child) => child.classList.toggle("active", child.dataset.tab === tab));
  draw();
};
const panel = document.getElementById("panel");
const can = (action) => caps.has(action);

async function post(url, body) {
  const res = await api(url, { method: "POST", body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function draw() {
  if (tab === "race") return drawRace();
  if (tab === "lobby") return drawLobby();
  if (tab === "players") return drawPlayers();
  if (tab === "settings") return drawSettings();
  if (tab === "results") return drawResults();
  if (tab === "staff") return drawStaff();
  if (tab === "security") return drawSecurity();
  if (tab === "audit") return drawAudit();
}

let known = new Set();
let signupsReady = false;
const control = document.getElementById("control");
async function drawControl() {
  const signups = await (await api(base + "/admin/signups")).json();
  const backups = can("settings") ? await (await api("/api/play/admin/backups")).json() : { backups: [] };
  const fresh = (signups.members || []).filter((m) => !known.has(m.id));
  if (signupsReady && signups.ping && fresh.length) {
    try {
      const audio = new AudioContext();
      const osc = audio.createOscillator();
      osc.frequency.value = 880;
      osc.connect(audio.destination);
      osc.start();
      osc.stop(audio.currentTime + 0.12);
    } catch { /* autoplay can block the chime */ }
  }
  signupsReady = true;
  known = new Set((signups.members || []).map((m) => m.id));
  const download = can("settings");
  control.innerHTML = `<h2><span class="live-dot"></span> Live sign-ups</h2>
    <p class="hint">People in the lobby right now. The ping only plays in this browser. It never removes anyone from Discord.</p>
    <label><input type="checkbox" id="ping"${signups.ping ? " checked" : ""}> Ping when someone new sits down</label>
    <div class="row-list">${(signups.members || []).map((m) => `<article class="person"><img alt="" src="${m.avatar}"><strong>${escapeHtml(m.displayName)}</strong><span>${m.ready ? "Ready" : "Waiting"}</span></article>`).join("") || "<p class='hint'>Nobody is in the lobby yet.</p>"}</div>
    ${download ? `<h2 style="margin-top:22px">Database backups</h2>
    <p class="hint">A daily backup is kept automatically. The newest 14 copies stay, and older files are deleted. Download is the database file, not a Discord action.</p>
    <button class="primary" id="backupNow" type="button">Back up now</button>
    <div class="row-list" style="margin-top:12px">${(backups.backups || []).map((row) => `<article class="person"><div><strong>${new Date(row.at).toLocaleString()}</strong><div class="hint">${row.automatic ? "Daily" : "Manual"} · ${row.bytes} bytes</div></div><a href="/api/play/admin/backups/${row.id}">Download</a></article>`).join("") || "<p class='hint'>No backups yet.</p>"}</div>` : ""}`;
  document.getElementById("ping").onchange = async (e) => {
    await api(base + "/admin/signups", { method: "POST", body: JSON.stringify({ ping: e.target.checked }) });
  };
  const backupNow = document.getElementById("backupNow");
  if (backupNow) backupNow.onclick = async () => { await api("/api/play/admin/backups", { method: "POST", body: "{}" }); drawControl(); };
  clearTimeout(drawControl._t);
  drawControl._t = setTimeout(drawControl, 3000);
}
drawControl();
async function drawRace() {
  const ov = await (await api(base + "/admin/overview")).json();
  const race = ov.race;
  panel.innerHTML = `<h2>Race control</h2>
    <p>${race ? `Race <code>${escapeHtml(race.id)}</code> · seed <code>${race.seed}</code>${race.paused ? " · paused" : ""}` : "No race is running."}</p>
    <div class="actions wrap">
      ${can("start") ? '<button class="primary" data-act="start">Start</button>' : ""}
      ${can("pause") ? `<button class="secondary" data-act="${race && race.paused ? "resume" : "pause"}">${race && race.paused ? "Resume" : "Pause"}</button>` : ""}
      ${can("stop") ? '<button class="secondary" data-act="stop">Stop</button>' : ""}
      ${can("restart") ? '<button class="secondary" data-act="restart">Restart</button>' : ""}
    </div>
    <p class="hint">Start uses only the server lobby. The seed is the same on every screen, so the race can be checked afterwards. Names cannot be injected from a browser.</p>`;
  panel.onclick = async (e) => {
    const button = e.target.closest("[data-act]");
    if (!button) return;
    const result = await post(base + "/admin/run", { action: button.dataset.act });
    if (!result.ok) alert(result.data.error === "need_two" ? "Need at least two players." : "Could not run that action.");
    else if (button.dataset.act === "start" && result.data.id) location.href = ctx.prefix + "/race/" + result.data.id;
    else drawRace();
  };
}

async function drawLobby() {
  const data = await (await api(base + "/lobby?limit=8")).json();
  panel.innerHTML = `<h2>Lobby</h2>
    <p>${data.readyCount} / ${data.total} ready · ${data.locked ? "Locked" : "Open"} · cap ${data.cap || "none"}</p>
    <div class="actions wrap">
      ${can("lock") ? `<button class="secondary" id="lock">${data.locked ? "Unlock lobby" : "Lock lobby"}</button>` : ""}
      ${can("randomize") ? '<button class="secondary" id="rand">Randomize unready</button>' : ""}
    </div>
    ${can("cap") ? `<form id="capForm" class="inline-form"><label>Player cap <input name="cap" type="number" min="0" max="${game.maxPlayers || 1000}" value="${data.cap || 0}"></label><button class="secondary">Set cap</button></form>` : ""}
    <p class="hint">A cap of 0 means no limit, up to ${game.maxPlayers || 1000} players. People already in stay in when the cap drops.</p>`;
  const lock = document.getElementById("lock");
  if (lock) lock.onclick = async () => { await post(base + "/lobby/lock", { locked: !data.locked }); drawLobby(); };
  const rand = document.getElementById("rand");
  if (rand) rand.onclick = async () => { await post(base + "/lobby/randomize", {}); drawLobby(); };
  const capForm = document.getElementById("capForm");
  if (capForm) capForm.onsubmit = async (e) => { e.preventDefault(); await post(base + "/lobby/cap", { cap: capForm.cap.value }); drawLobby(); };
}

async function drawPlayers(q = "") {
  const data = await (await api(base + "/admin/players?q=" + encodeURIComponent(q) + "&limit=40")).json();
  panel.innerHTML = `<h2>Players</h2>
    <form id="pq" class="inline-form"><input name="q" value="${escapeHtml(q)}" placeholder="Find a player"><button class="secondary">Search</button></form>
    <div class="table-wrap"><table class="admin-table">
      <thead><tr><th>Player</th><th>Look</th><th></th></tr></thead>
      <tbody>${(data.members || []).map((m) => `<tr>
        <td><strong>${escapeHtml(m.displayName)}</strong><div class="hint">${escapeHtml(m.id)} · ${m.ready ? "ready" : "not ready"}</div></td>
        <td>${escapeHtml(m.colorId)} / ${escapeHtml(m.accessoryId)}</td>
        <td class="row-actions">
          ${can("look") && game.cosmetics ? `<button class="secondary" data-reset="${m.id}">Reset look</button>` : ""}
          ${can("kick") && m.role !== "owner" ? `<button class="secondary" data-kick="${m.id}">Remove</button>` : ""}
        </td>
      </tr>`).join("") || "<tr><td>No players.</td></tr>"}</tbody>
    </table></div>
    <p class="hint">${data.total} in this lobby. Remove only drops them from this event. It does not touch their Discord account.</p>`;
  document.getElementById("pq").onsubmit = (e) => { e.preventDefault(); drawPlayers(e.target.q.value); };
  panel.onclick = async (e) => {
    const kick = e.target.closest("[data-kick]");
    const reset = e.target.closest("[data-reset]");
    if (kick) {
      if (!confirm("Remove this player from the lobby? This is not a Discord ban.")) return;
      await post(base + "/lobby/kick", { id: kick.dataset.kick });
      drawPlayers(q);
    }
    if (reset) {
      await post(base + "/admin/look", { id: reset.dataset.reset, reset: true });
      drawPlayers(q);
    }
  };
}

function fieldHtml(field, settings) {
  const value = settings[field.key];
  if (field.type === "boolean") return `<label><input type="checkbox" name="${escapeHtml(field.key)}"${value ? " checked" : ""}> ${escapeHtml(field.label)}</label>`;
  if (field.type === "select") {
    return `<label>${escapeHtml(field.label)}<select name="${escapeHtml(field.key)}">${(field.options || []).map((option) => `<option value="${escapeHtml(option.value)}"${String(value) === option.value ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select></label>`;
  }
  const type = field.type === "number" ? "number" : "text";
  const extra = field.type === "number" ? ` min="${field.min ?? 0}" max="${field.max ?? ""}` : ` maxlength="${field.maxLength || 80}"`;
  return `<label>${escapeHtml(field.label)}<input name="${escapeHtml(field.key)}" type="${type}" value="${escapeHtml(value ?? "")}"${extra}>${field.help ? `<small class="hint">${escapeHtml(field.help)}</small>` : ""}</label>`;
}

async function drawSettings() {
  const ov = await (await api(base + "/admin/overview")).json();
  const fields = ov.schema || [];
  panel.innerHTML = `<h2>${escapeHtml(game.name)} settings</h2>
    <form id="sf" class="stack">${fields.map((field) => fieldHtml(field, ov.settings || {})).join("")}<button class="primary">Save settings</button></form>
    <p class="hint">These fields come from the game module. The next game adds its own schema and shows up here without a new admin page.</p>`;
  document.getElementById("sf").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const body = {};
    for (const field of fields) {
      if (field.type === "boolean") body[field.key] = Boolean(form.elements[field.key]?.checked);
      else body[field.key] = form.elements[field.key]?.value;
    }
    await post(base + "/admin/settings", body);
    drawSettings();
  };
}

async function drawResults() {
  const data = await (await api(base + "/admin/history")).json();
  panel.innerHTML = `<h2>Results</h2>
    ${can("history") ? `<p><a class="secondary" href="${base}/admin/history.csv">Download CSV</a></p>` : ""}
    <div class="table-wrap"><table class="admin-table">
      <thead><tr><th>When</th><th>Champion</th><th>Seed</th><th>Field</th></tr></thead>
      <tbody>${(data.history || []).map((row) => `<tr>
        <td>${new Date(row.finishedAt || row.startedAt).toLocaleString()}</td>
        <td>${escapeHtml(row.champion || "—")}</td>
        <td><code>${row.seed ?? ""}</code></td>
        <td>${(row.names || []).length}</td>
      </tr>`).join("") || '<tr><td colspan="4">No events recorded yet.</td></tr>'}</tbody>
    </table></div>
    <p class="hint">The seed is stored with the result so anyone can check that the event was fair.</p>`;
}

async function drawStaff() {
  const data = await (await api("/api/play/admin/staff")).json();
  const games = (ctx.cfg.games || []).filter((item) => !item.skeleton || ctx.cfg.dev);
  panel.innerHTML = `<h2>Staff</h2>
    <p class="hint">Owner, admin, and mod apply to every hosted game. Dashboard access is still ADMIN_DISCORD_IDS.</p>
    <label>Game <select id="gameSwitch">${games.map((item) => `<option value="${escapeHtml(item.path)}"${item.id === game.id ? " selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}</select></label>
    <div class="table-wrap"><table class="admin-table">
      <thead><tr><th>Person</th><th>Role</th><th>Source</th></tr></thead>
      <tbody>${(data.staff || []).map((row) => `<tr><td>${escapeHtml(row.name)} <span class="hint">${escapeHtml(row.id)}</span></td><td>${escapeHtml(row.role)}</td><td>${escapeHtml(row.source)}</td></tr>`).join("")}</tbody>
    </table></div>
    ${can("staff") ? `<form id="stf" class="inline-form"><input name="id" placeholder="Discord ID" required><select name="role"><option value="admin">Admin</option><option value="mod">Mod</option><option value="player">Remove role</option></select><button class="primary">Update role</button></form>` : '<p class="hint">Only the owner can add or remove staff.</p>'}`;
  document.getElementById("gameSwitch").onchange = (e) => { location.href = e.target.value + "/admin?tab=staff"; };
  const form = document.getElementById("stf");
  if (form) form.onsubmit = async (e) => { e.preventDefault(); await post("/api/play/admin/staff", { id: form.id.value, role: form.role.value }); drawStaff(); };
}

async function drawSecurity() {
  const data = await (await api("/api/play/admin/security?status=pending")).json();
  const all = await (await api("/api/play/admin/security?status=all&limit=20")).json();
  const settings = data.settings;
  panel.innerHTML = `<h2>Security</h2>
    <p class="hint">Same IP, same device, or a new Discord account. Approving a shared IP lets a household in. Deny only removes them from the lobby. Raw IP addresses are never stored.</p>
    <h3>Pending flags</h3>
    <div class="table-wrap"><table class="admin-table">
      <thead><tr><th>Type</th><th>Account</th><th></th></tr></thead>
      <tbody>${(data.flags || []).map((flag) => `<tr>
        <td>${escapeHtml(flag.type)}</td>
        <td>${escapeHtml(flag.username)} <span class="hint">${escapeHtml(flag.accountId)}</span></td>
        <td class="row-actions"><button class="primary" data-approve="${flag.id}">Approve</button><button class="secondary" data-deny="${flag.id}">Deny</button></td>
      </tr>`).join("") || '<tr><td colspan="3">Nothing pending.</td></tr>'}</tbody>
    </table></div>
    <h3>Shared-IP allowlist</h3>
    <ul class="plain">${(data.allowlist || []).map((row) => `<li><code>${escapeHtml(row.ipHash)}</code> — ${escapeHtml(row.note || "")}</li>`).join("") || "<li>Empty</li>"}</ul>
    ${can("settings") ? `<form id="sec" class="stack">
      <label>Minimum account age (days) <input name="accountMinAgeDays" type="number" min="0" value="${settings.accountMinAgeDays}"></label>
      <label>Minimum days in server <input name="minGuildDays" type="number" min="0" value="${settings.minGuildDays}"></label>
      <label><input type="checkbox" name="requireVerifiedEmail"${settings.requireVerifiedEmail ? " checked" : ""}> Require verified email</label>
      <p class="hint">VPN and proxy checks are off by default and use no paid API. They cannot catch every alt.</p>
      <button class="primary">Save security settings</button>
    </form>` : ""}
    <h3>Recent flags</h3>
    <ul class="plain">${(all.flags || []).slice(0, 12).map((flag) => `<li>${escapeHtml(flag.type)} · ${escapeHtml(flag.username)} · ${escapeHtml(flag.status)}</li>`).join("") || "<li>None yet</li>"}</ul>`;
  panel.onclick = async (e) => {
    const approve = e.target.closest("[data-approve]");
    const deny = e.target.closest("[data-deny]");
    if (approve) { await post("/api/play/admin/security/approve", { id: approve.dataset.approve, note: "household" }); drawSecurity(); }
    if (deny) { await post("/api/play/admin/security/deny", { id: deny.dataset.deny }); drawSecurity(); }
  };
  const form = document.getElementById("sec");
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    await post("/api/play/admin/security/settings", {
      accountMinAgeDays: Number(form.accountMinAgeDays.value),
      minGuildDays: Number(form.minGuildDays.value),
      requireVerifiedEmail: form.requireVerifiedEmail.checked,
    });
    drawSecurity();
  };
}

async function drawAudit() {
  const data = await (await api("/api/play/admin/audit?limit=50")).json();
  const rows = (entries) => (entries || []).map((entry) => `<tr>
    <td>${new Date(entry.at).toLocaleString()}</td>
    <td>${escapeHtml(entry.actor?.name || "—")} <span class="hint">${escapeHtml(entry.actor?.role || "")}</span></td>
    <td>${escapeHtml(entry.action)}</td>
    <td>${escapeHtml(entry.detail || "")}</td>
  </tr>`).join("") || '<tr><td colspan="4">Empty</td></tr>';
  panel.innerHTML = `<h2>Audit log</h2>
    <form id="aq" class="inline-form"><input name="q" placeholder="Filter actions"><button class="secondary">Search</button></form>
    <div class="table-wrap"><table class="admin-table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead><tbody>${rows(data.entries)}</tbody></table></div>`;
  document.getElementById("aq").onsubmit = async (e) => {
    e.preventDefault();
    const next = await (await api("/api/play/admin/audit?q=" + encodeURIComponent(e.target.q.value) + "&limit=50")).json();
    panel.querySelector("tbody").innerHTML = rows(next.entries);
  };
}

draw();
