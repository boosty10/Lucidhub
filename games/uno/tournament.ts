// UNO tournaments on the hub's database and Discord ids. Login, staff, and chat mutes
// stay on the hub. Ban and block lists from JFLO-UNO are not here.

import { config } from "../../src/server/config.ts";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { FastifyInstance } from "fastify";
import { db } from "../../src/server/db.ts";
import { sessionFromRequest } from "../../src/server/auth.ts";
import { isStaff, roleOf } from "../../src/server/platform/roles.ts";
import { startRoster } from "../../src/server/platform/lobby.ts";
import { finishPlayEvent, getPlayUser, insertPlayEvent } from "../../src/server/platform/store.ts";
import type { RunPlayer } from "../../src/server/platform/types.ts";
import { abandonMatch, discardMatch, expireMatchClock, forfeitSeat, onMatchAbandoned, onMatchFinished, playOutMatch, runMatchClock, setMatchLimits, setTablePaused, sweepMatches } from "./match.ts";
import { describeSeries, nextOccurrence } from "./series.ts";
import { simulateCrowd } from "./simulate.ts";

export function ensureUnoSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS uno_tournaments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'REGISTRATION',
      table_size INTEGER NOT NULL DEFAULT 5,
      max_players INTEGER NOT NULL DEFAULT 100,
      turn_seconds INTEGER NOT NULL DEFAULT 30,
      advance_count INTEGER NOT NULL DEFAULT 1,
      check_in INTEGER NOT NULL DEFAULT 0,
      prize_description TEXT,
      prize_status TEXT NOT NULL DEFAULT 'PENDING',
      champion_id TEXT,
      champion_name TEXT,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      finished_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS uno_entries (
      tournament_id TEXT NOT NULL,
      discord_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      checked_in INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (tournament_id, discord_id)
    );
    CREATE TABLE IF NOT EXISTS uno_rounds (
      id TEXT PRIMARY KEY,
      tournament_id TEXT NOT NULL,
      round_index INTEGER NOT NULL,
      is_final INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS uno_bracket_tables (
      id TEXT PRIMARY KEY,
      round_id TEXT NOT NULL,
      tournament_id TEXT NOT NULL,
      label TEXT NOT NULL,
      run_id TEXT,
      status TEXT NOT NULL DEFAULT 'WAITING',
      players_json TEXT NOT NULL,
      advancers_json TEXT
    );
    CREATE TABLE IF NOT EXISTS uno_fan_picks (
      table_run_id TEXT NOT NULL,
      discord_id TEXT NOT NULL,
      pick_id TEXT NOT NULL,
      PRIMARY KEY (table_run_id, discord_id)
    );
    CREATE TABLE IF NOT EXISTS uno_table_chat (
      id INTEGER PRIMARY KEY,
      run_id TEXT NOT NULL,
      discord_id TEXT NOT NULL,
      username TEXT NOT NULL,
      body TEXT NOT NULL,
      at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS uno_reactions (
      id INTEGER PRIMARY KEY,
      run_id TEXT NOT NULL,
      discord_id TEXT NOT NULL,
      username TEXT NOT NULL,
      emoji TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS uno_series (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      weekdays TEXT NOT NULL,
      start_time TEXT NOT NULL,
      time_zone TEXT NOT NULL DEFAULT 'America/New_York',
      table_size INTEGER NOT NULL DEFAULT 5,
      max_players INTEGER NOT NULL DEFAULT 100,
      turn_seconds INTEGER NOT NULL DEFAULT 30,
      advance_count INTEGER NOT NULL DEFAULT 1,
      check_in INTEGER NOT NULL DEFAULT 0,
      prize_description TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
  `);
  for (const [column, definition] of [
    ["series_id", "TEXT"],
    ["scheduled_start_at", "INTEGER"],
    ["auto_start", "INTEGER NOT NULL DEFAULT 1"],
    ["mode", "TEXT NOT NULL DEFAULT 'LIVE'"],
  ] as const) {
    const cols = db.prepare(`PRAGMA table_info(uno_tournaments)`).all() as { name: string }[];
    if (!cols.some((col) => col.name === column)) db.exec(`ALTER TABLE uno_tournaments ADD COLUMN ${column} ${definition}`);
  }
}

ensureUnoSchema();

export const REACTIONS = ["😂", "🔥", "😭", "💀", "👑", "❤️", "🖕"] as const;

const chatHits = new Map<string, number[]>();
const reactHits = new Map<string, number[]>();

function rateLimited(hits: Map<string, number[]>, key: string, max: number, windowMs: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}

interface TournamentRow {
  id: string;
  name: string;
  status: string;
  table_size: number;
  max_players: number;
  turn_seconds: number;
  advance_count: number;
  check_in: number;
  prize_description: string | null;
  prize_status: string;
  champion_id: string | null;
  champion_name: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

interface BracketTable {
  id: string;
  round_id: string;
  tournament_id: string;
  label: string;
  run_id: string | null;
  status: string;
  players_json: string;
  advancers_json: string | null;
}

function id() {
  return randomBytes(6).toString("hex");
}

function tournament(tid: string) {
  return db.prepare(`SELECT * FROM uno_tournaments WHERE id = ?`).get(tid) as TournamentRow | undefined;
}

function entries(tid: string) {
  return db.prepare(`SELECT discord_id, display_name, checked_in FROM uno_entries WHERE tournament_id = ? ORDER BY display_name`).all(tid) as {
    discord_id: string;
    display_name: string;
    checked_in: number;
  }[];
}

function playersOf(raw: string) {
  try {
    const parsed = JSON.parse(raw) as { id: string; name: string }[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function listTournaments() {
  const rows = db.prepare(`SELECT * FROM uno_tournaments ORDER BY created_at DESC LIMIT 40`).all() as unknown as TournamentRow[];
  return rows.map((row) => ({ ...publicTournament(row), entrants: entries(row.id).length }));
}

function publicTournament(row: TournamentRow) {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    tableSize: row.table_size,
    maxPlayers: row.max_players,
    turnSeconds: row.turn_seconds,
    advance: row.advance_count,
    checkIn: row.check_in === 1,
    prize: row.prize_description,
    prizeStatus: row.prize_status,
    championId: row.champion_id,
    championName: row.champion_name,
  };
}

export function bracketOf(tid: string) {
  const row = tournament(tid);
  if (!row) return null;
  const rounds = db.prepare(`SELECT id, round_index, is_final FROM uno_rounds WHERE tournament_id = ? ORDER BY round_index`).all(tid) as {
    id: string;
    round_index: number;
    is_final: number;
  }[];
  return {
    tournament: publicTournament(row),
    rounds: rounds.map((round) => ({
      id: round.id,
      index: round.round_index,
      isFinal: round.is_final === 1,
      tables: (db.prepare(`SELECT * FROM uno_bracket_tables WHERE round_id = ? ORDER BY label`).all(round.id) as unknown as BracketTable[]).map((table) => ({
        id: table.id,
        label: table.label,
        runId: table.run_id,
        status: table.status,
        players: playersOf(table.players_json),
        advancers: playersOf(table.advancers_json || "[]").map((player) => player.id),
      })),
    })),
  };
}

/** Tables of 2–10. A leftover single player borrows from the previous table. If that table only has two seats, the two tables merge, and the result still stays within 10. */
export function planGroups<T>(people: T[], tableSize: number): { groups: T[][]; final: boolean } | { error: string; status: number } {
  const cap = Math.max(2, Math.min(10, Math.floor(tableSize) || 2));
  if (people.length < 2) return { error: "need_two", status: 400 };
  if (people.length <= cap) return { groups: [people], final: true };
  const groups: T[][] = [];
  const copy = [...people];
  while (copy.length) groups.push(copy.splice(0, cap));
  while (groups.length > 1 && (groups[groups.length - 1]?.length ?? 0) < 2) {
    const last = groups[groups.length - 1];
    const prev = groups[groups.length - 2];
    if (!last || !prev) return { error: "cannot_seat", status: 400 };
    if (prev.length > 2) {
      const moved = prev.pop();
      if (moved === undefined) return { error: "cannot_seat", status: 400 };
      last.unshift(moved);
      continue;
    }
    if (prev.length + last.length > 10) return { error: "cannot_seat", status: 400 };
    prev.push(...last);
    groups.pop();
  }
  if (groups.some((group) => group.length < 2 || group.length > 10)) return { error: "cannot_seat", status: 400 };
  return { groups, final: false };
}

function seatRound(row: TournamentRow, people: { id: string; name: string }[], roundIndex: number, actorId: string): { error: string; status: number } | null {
  if (row.advance_count >= row.table_size) return { error: "advance_too_high", status: 400 };
  const planned = planGroups(people, row.table_size);
  if ("error" in planned) return planned;
  const roundId = id();
  const startedRuns: string[] = [];
  db.prepare(`INSERT INTO uno_rounds (id, tournament_id, round_index, is_final) VALUES (?, ?, ?, ?)`).run(roundId, row.id, roundIndex, planned.final ? 1 : 0);
  const rollback = (reason: { error: string; status: number }) => {
    db.prepare(`DELETE FROM uno_bracket_tables WHERE round_id = ?`).run(roundId);
    db.prepare(`DELETE FROM uno_rounds WHERE id = ?`).run(roundId);
    for (const runId of startedRuns) discardMatch(runId);
    return reason;
  };
  for (const [index, group] of planned.groups.entries()) {
    const advance = planned.final ? 1 : Math.min(row.advance_count, group.length - 1);
    if (advance < 1 || advance >= group.length) return rollback({ error: "advance_too_high", status: 400 });
    const roster: RunPlayer[] = group.map((player) => ({
      id: player.id,
      username: player.name,
      displayName: player.name,
      raceName: player.name,
      cosmetics: {},
      ready: true,
      role: "player",
    }));
    const actorUser = getPlayUser(actorId);
    const started = startRoster("uno", { id: actorId, name: actorUser?.displayName || "Host", role: roleOf(actorId) }, roster, {
      casual: true,
      settings: { title: row.name, turnSeconds: row.turn_seconds, advance },
      announce: false,
    });
    if ("error" in started) return rollback({ error: started.error, status: started.status });
    startedRuns.push(started.id);
    db.prepare(
      `INSERT INTO uno_bracket_tables (id, round_id, tournament_id, label, run_id, status, players_json) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)`,
    ).run(id(), roundId, row.id, `Table ${index + 1}`, started.id, JSON.stringify(group));
  }
  return null;
}

function crown(row: TournamentRow, winner: { id: string; name: string }) {
  const now = Date.now();
  db.prepare(`UPDATE uno_tournaments SET status = 'COMPLETED', champion_id = ?, champion_name = ?, finished_at = ?, mode = COALESCE(mode, 'LIVE') WHERE id = ?`).run(winner.id, winner.name, now, row.id);
  const eventId = id();
  insertPlayEvent("uno", { id: eventId, title: row.name, seed: 0, names: [winner.name], startedAt: now }, { players: [{ id: winner.id, name: winner.name }], names: [winner.name], tournamentId: row.id });
  finishPlayEvent(eventId, winner.name, winner.id, [{ id: winner.id, name: winner.name, place: 1 }]);
}

function continueRound(table: BracketTable, actorId: string) {
  const row = tournament(table.tournament_id);
  if (!row || row.status === "CANCELED" || row.status === "COMPLETED") return;
  const round = db.prepare(`SELECT id, round_index, is_final FROM uno_rounds WHERE id = ?`).get(table.round_id) as { id: string; round_index: number; is_final: number } | undefined;
  if (!round) return;
  const siblings = db.prepare(`SELECT status, advancers_json FROM uno_bracket_tables WHERE round_id = ?`).all(round.id) as { status: string; advancers_json: string | null }[];
  if (siblings.some((item) => item.status === "ACTIVE")) return;
  const next = siblings.filter((item) => item.status === "COMPLETE").flatMap((item) => playersOf(item.advancers_json || "[]"));
  if (next.length < 2) {
    const winner = next[0];
    if (winner) crown(row, winner);
    else db.prepare(`UPDATE uno_tournaments SET status = 'CANCELED', finished_at = ? WHERE id = ? AND status = 'IN_PROGRESS'`).run(Date.now(), row.id);
    return;
  }
  const seated = seatRound(row, next, round.round_index + 1, actorId);
  if (seated) db.prepare(`UPDATE uno_tournaments SET status = 'CANCELED', finished_at = ? WHERE id = ? AND status = 'IN_PROGRESS'`).run(Date.now(), row.id);
}

onMatchFinished((runId, winnerId, advancerIds) => {
  const table = db.prepare(`SELECT * FROM uno_bracket_tables WHERE run_id = ?`).get(runId) as BracketTable | undefined;
  if (!table || table.status !== "ACTIVE") return;
  const people = playersOf(table.players_json);
  const advancers = advancerIds.map((pid) => people.find((player) => player.id === pid)).filter((player): player is { id: string; name: string } => Boolean(player));
  if (!advancers.length) {
    const winner = people.find((player) => player.id === winnerId);
    if (winner) advancers.push(winner);
  }
  db.prepare(`UPDATE uno_bracket_tables SET status = 'COMPLETE', advancers_json = ? WHERE id = ? AND status = 'ACTIVE'`).run(JSON.stringify(advancers), table.id);
  continueRound(table, winnerId);
});

onMatchAbandoned((runId) => {
  const table = db.prepare(`SELECT * FROM uno_bracket_tables WHERE run_id = ?`).get(runId) as BracketTable | undefined;
  if (!table || table.status !== "ACTIVE") return;
  db.prepare(`UPDATE uno_bracket_tables SET status = 'CANCELLED', advancers_json = '[]' WHERE id = ? AND status = 'ACTIVE'`).run(table.id);
  continueRound(table, table.tournament_id);
});

export function resetTournaments() {
  chatHits.clear();
  reactHits.clear();
  for (const table of ["uno_reactions", "uno_table_chat", "uno_fan_picks", "uno_bracket_tables", "uno_rounds", "uno_entries", "uno_tournaments", "uno_series"]) {
    try {
      db.prepare(`DELETE FROM ${table}`).run();
    } catch {
      /* schema is created on import; a fresh process may not have it yet */
    }
  }
}

function esc(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/platform/theme.css"><link rel="stylesheet" href="/play/uno/assets/jflo-uno.css"></head><body><div class="shell wide">${body}</div></body></html>`;
}

function renderBracket(tid: string) {
  const bracket = bracketOf(tid);
  if (!bracket) return page("Tournament", "<p>This tournament is not here.</p>");
  const t = bracket.tournament;
  const rounds = bracket.rounds
    .map((round) => {
      const tables = round.tables
        .map((table) => {
          const names = table.players
            .map((player) => {
              const won = table.advancers[0] === player.id;
              const advanced = table.advancers.includes(player.id);
              return `<li>${won ? "👑 " : advanced ? "🥈 " : ""}${esc(player.name)}</li>`;
            })
            .join("");
          const watch = table.status !== "COMPLETE" && table.runId ? `<a href="/play/uno/watch/${esc(table.runId)}">Watch</a>` : `<span>${esc(table.status.toLowerCase())}</span>`;
          return `<article class="jflo-results-panel"><strong>${esc(table.label)}</strong> ${watch}<ul>${names}</ul></article>`;
        })
        .join("");
      return `<section><h2>${round.isFinal ? "Final table" : `Round ${round.index + 1}`}</h2>${tables}</section>`;
    })
    .join("");
  const champion = t.championName
    ? `<p class="winner-name">Champion ${esc(t.championName)}</p><p>${esc(t.prize || "JFLO tournament prize")} · ${esc(t.prizeStatus)}</p>`
    : "";
  return page(
    t.name,
    `<header class="top"><a class="brand" href="/play">JFLO <b>GAMES</b></a><nav><a href="/play/uno">UNO</a><a href="/play/uno/tournaments">Tournaments</a></nav></header>
    <div class="kicker">JFLO tournament</div><h1>${esc(t.name)}</h1><p class="hint">${esc(t.status)} · top ${t.advance} advance until the final · ${esc(t.prize || "Prize to be announced")} · ${esc(t.prizeStatus)}</p>${champion}
    <div class="jflo-results-bracket">${rounds || "<p class=\"hint\">The bracket appears when a host starts the tournament.</p>"}</div>`,
  );
}

function renderTournaments(staff: boolean) {
  const rows = listTournaments()
    .map((row) => `<article class="panel"><h2>${esc(row.name)}</h2><p class="hint">${esc(row.status)} · ${row.entrants} entered · ${esc(row.prize || "Prize to be announced")} · ${esc(row.prizeStatus)}</p><p><a class="secondary" href="/play/uno/bracket/${esc(row.id)}">Bracket</a></p><div class="actions" data-id="${esc(row.id)}"></div></article>`)
    .join("");
  const form = staff
    ? `<section class="panel"><h2>Host a tournament</h2><label>Name <input id="tName" value="Friday Night UNO"></label><label>Table size <input id="tSize" type="number" min="2" max="10" value="5"></label><label>Advance <input id="tAdv" type="number" min="1" max="2" value="1"></label><label>Prize <input id="tPrize" value="JFLO crown"></label><label><input id="tCheck" type="checkbox"> Check-in required</label><button class="primary" id="createT" type="button">Create</button></section>
    <section class="panel"><h2>Recurring series</h2><p class="hint">The hub clock opens the next sign-up and starts it when that time arrives and at least two people have joined.</p><label>Name <input id="sName" value="Friday Night UNO"></label><label>Weekdays <input id="sDays" value="5" placeholder="5 or 1,3,5"></label><label>Time <input id="sTime" value="20:00"></label><button class="primary" id="createS" type="button">Save series</button></section>`
    : "";
  return page(
    "UNO tournaments",
    `<header class="top"><a class="brand" href="/play">JFLO <b>GAMES</b></a></header>
    <div class="kicker">JFLO UNO</div><h1>Tournaments</h1><p class="sub">Same Discord account as the hub. A host deals the bracket. Watching a table does not show anyone's hand.</p>
    ${form}<div id="list">${rows || "<p class=\"hint\">No tournaments yet.</p>"}</div>
    <script type="module">
      import { api } from "/platform/hub-ui.js";
      const me = await (await api("/api/play/uno/me")).json();
      document.querySelectorAll("[data-id]").forEach((box) => {
        const id = box.getAttribute("data-id");
        box.innerHTML = '<button type="button" class="primary" data-join>Join</button>' + (me.isStaff ? '<button type="button" class="secondary" data-start>Start</button><button type="button" class="secondary" data-prize>Mark prize delivered</button>' : "");
        box.querySelector("[data-join]").onclick = async () => { await api("/api/play/uno/tournaments/" + id + "/join", { method: "POST", body: "{}" }); location.reload(); };
        const start = box.querySelector("[data-start]");
        if (start) start.onclick = async () => { const res = await api("/api/play/uno/tournaments/" + id + "/start", { method: "POST", body: "{}" }); const data = await res.json(); if (!res.ok) alert(data.error || "Could not start"); else location.href = "/play/uno/bracket/" + id; };
        const prize = box.querySelector("[data-prize]");
        if (prize) prize.onclick = async () => { await api("/api/play/uno/tournaments/" + id + "/prize", { method: "POST", body: JSON.stringify({ status: "DELIVERED" }) }); location.reload(); };
      });
      const create = document.getElementById("createT");
      if (create) create.onclick = async () => {
        const res = await api("/api/play/uno/tournaments", { method: "POST", body: JSON.stringify({ name: document.getElementById("tName").value, tableSize: Number(document.getElementById("tSize").value), advance: Number(document.getElementById("tAdv").value), prize: document.getElementById("tPrize").value, checkIn: document.getElementById("tCheck").checked }) });
        if (res.ok) location.reload();
      };
      const series = document.getElementById("createS");
      if (series) series.onclick = async () => {
        const res = await api("/api/play/uno/series", { method: "POST", body: JSON.stringify({ name: document.getElementById("sName").value, weekdays: document.getElementById("sDays").value, startTime: document.getElementById("sTime").value }) });
        if (res.ok) location.reload();
      };
    </script>`,
  );
}

interface SeriesRow {
  id: string;
  name: string;
  weekdays: string;
  start_time: string;
  time_zone: string;
  table_size: number;
  max_players: number;
  turn_seconds: number;
  advance_count: number;
  check_in: number;
  prize_description: string | null;
  active: number;
}

function openSeriesDate(series: SeriesRow, now: Date) {
  const at = nextOccurrence({ weekdays: series.weekdays, startTime: series.start_time, timeZone: series.time_zone }, now);
  if (!at) return null;
  const when = at.toLocaleDateString("en-US", { timeZone: series.time_zone, month: "short", day: "numeric" });
  const tid = id();
  db.prepare(
    `INSERT INTO uno_tournaments (id, name, status, table_size, max_players, turn_seconds, advance_count, check_in, prize_description, prize_status, created_at, series_id, scheduled_start_at, auto_start, mode)
     VALUES (?, ?, 'REGISTRATION', ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, 1, 'LIVE')`,
  ).run(tid, `${series.name} · ${when}`, series.table_size, series.max_players, series.turn_seconds, series.advance_count, series.check_in, series.prize_description, Date.now(), series.id, at.getTime());
  return { id: tid, at: at.getTime(), name: `${series.name} · ${when}` };
}

export function ensureSeries(now = new Date()) {
  const list = db.prepare(`SELECT * FROM uno_series WHERE active = 1`).all() as unknown as SeriesRow[];
  const created: { id: string; at: number; name: string }[] = [];
  for (const series of list) {
    const open = db.prepare(`SELECT id FROM uno_tournaments WHERE series_id = ? AND status = 'REGISTRATION'`).get(series.id);
    if (open) continue;
    const next = openSeriesDate(series, now);
    if (next) created.push(next);
  }
  return created;
}

function releaseShortSeriesWeeks(now: number) {
  const due = db.prepare(`SELECT * FROM uno_tournaments WHERE series_id IS NOT NULL AND status = 'REGISTRATION' AND scheduled_start_at IS NOT NULL AND scheduled_start_at <= ?`).all(now) as unknown as TournamentRow[];
  for (const row of due) {
    const people = entries(row.id).filter((entry) => !row.check_in || entry.checked_in);
    if (people.length >= 2) continue;
    db.prepare(`UPDATE uno_tournaments SET status = 'CANCELED', finished_at = ? WHERE id = ? AND status = 'REGISTRATION'`).run(now, row.id);
  }
}

export function tickAutoStart(now = Date.now()) {
  releaseShortSeriesWeeks(now);
  ensureSeries(new Date(now));
  const due = db.prepare(`SELECT * FROM uno_tournaments WHERE status = 'REGISTRATION' AND auto_start = 1 AND scheduled_start_at IS NOT NULL AND scheduled_start_at <= ?`).all(now) as unknown as TournamentRow[];
  const started: string[] = [];
  for (const row of due) {
    const people = entries(row.id)
      .filter((entry) => !row.check_in || entry.checked_in)
      .map((entry) => ({ id: entry.discord_id, name: entry.display_name }));
    if (people.length < 2) continue;
    const claimed = db.prepare(`UPDATE uno_tournaments SET status = 'IN_PROGRESS', started_at = ? WHERE id = ? AND status = 'REGISTRATION'`).run(now, row.id);
    if (Number(claimed.changes) !== 1) continue;
    const seated = seatRound(row, people, 0, people[0]!.id);
    if (seated) {
      db.prepare(`UPDATE uno_tournaments SET status = 'REGISTRATION', started_at = NULL WHERE id = ? AND status = 'IN_PROGRESS'`).run(row.id);
      continue;
    }
    started.push(row.id);
  }
  return started;
}

const seriesClock = setInterval(() => {
  try {
    tickAutoStart();
  } catch {
    /* a bad row must not stop the hub */
  }
}, 60_000);
seriesClock.unref?.();

function badgesFor(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 80);
  const champs = db.prepare(`SELECT champion_id FROM uno_tournaments WHERE status = 'COMPLETED' AND IFNULL(mode, 'LIVE') = 'LIVE' AND champion_id IS NOT NULL`).all() as unknown as { champion_id: string }[];
  const out: Record<string, { kind: string; label: string; icon: string; tip: string }[]> = {};
  for (const discordId of unique) {
    const wins = champs.filter((row) => row.champion_id === discordId).length;
    const list: { kind: string; label: string; icon: string; tip: string }[] = [];
    if (isStaff(discordId)) list.push({ kind: "mod", label: "MOD", icon: "", tip: "JFLO moderator" });
    if (wins >= 2) list.push({ kind: "multi", label: `×${wins}`, icon: "👑", tip: `Won ${wins} JFLO tournaments` });
    else if (wins === 1) list.push({ kind: "champ", label: "Champion", icon: "👑", tip: "Won a JFLO tournament" });
    else list.push({ kind: "new", label: "New", icon: "🎂", tip: "Playing their first JFLO tournament" });
    out[discordId] = list.slice(0, 2);
  }
  return out;
}

export function registerUnoRoutes(app: FastifyInstance) {
  const userOf = (req: Parameters<typeof sessionFromRequest>[0]) => {
    const row = sessionFromRequest(req);
    if (!row) return null;
    return getPlayUser(row.discordId);
  };

  app.get("/play/uno/tournaments", async (req, reply) => {
    const user = userOf(req);
    if (!user) return reply.redirect("/play/uno");
    return reply.type("text/html").send(renderTournaments(isStaff(user.discordId)));
  });
  app.get<{ Params: { id: string } }>("/play/uno/bracket/:id", async (req, reply) => {
    if (!userOf(req)) return reply.redirect("/play/uno");
    return reply.type("text/html").send(renderBracket(req.params.id));
  });
  app.get<{ Params: { id: string } }>("/play/uno/watch/:id", async (req, reply) => {
    if (!userOf(req)) return reply.redirect("/play/uno");
    const html = readFileSync(resolve(import.meta.dirname, "client/run.html"), "utf8");
    return reply.type("text/html").send(html);
  });

  app.get("/api/play/uno/tournaments", async () => ({ tournaments: listTournaments() }));

  app.post<{ Body: { name?: string; tableSize?: number; advance?: number; turnSeconds?: number; prize?: string; checkIn?: boolean; maxPlayers?: number } }>("/api/play/uno/tournaments", async (req, reply) => {
    const user = userOf(req);
    if (!user || !isStaff(user.discordId)) return reply.code(403).send({ error: "forbidden" });
    const tid = id();
    const name = String(req.body?.name || "JFLO UNO").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || "JFLO UNO";
    const tableSize = Math.max(2, Math.min(10, Number(req.body?.tableSize) || 5));
    const advance = req.body?.advance == null ? 1 : Number(req.body.advance);
    if (!Number.isInteger(advance) || advance < 1 || advance >= tableSize) return reply.code(400).send({ error: "advance_too_high" });
    db.prepare(
      `INSERT INTO uno_tournaments (id, name, status, table_size, max_players, turn_seconds, advance_count, check_in, prize_description, prize_status, created_at)
       VALUES (?, ?, 'REGISTRATION', ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
    ).run(
      tid,
      name,
      tableSize,
      Math.max(2, Math.min(200, Number(req.body?.maxPlayers) || 100)),
      Math.max(10, Math.min(120, Number(req.body?.turnSeconds) || 30)),
      advance,
      req.body?.checkIn ? 1 : 0,
      String(req.body?.prize || "").slice(0, 120),
      Date.now(),
    );
    return { id: tid };
  });

  app.post<{ Params: { id: string } }>("/api/play/uno/tournaments/:id/join", async (req, reply) => {
    const user = userOf(req);
    const row = tournament(req.params.id);
    if (!user) return reply.code(401).send({ error: "auth" });
    if (!row || row.status !== "REGISTRATION") return reply.code(409).send({ error: "closed" });
    if (entries(row.id).length >= row.max_players) return reply.code(409).send({ error: "full" });
    db.prepare(`INSERT INTO uno_entries (tournament_id, discord_id, display_name, checked_in) VALUES (?, ?, ?, ?) ON CONFLICT(tournament_id, discord_id) DO NOTHING`).run(row.id, user.discordId, user.displayName, row.check_in ? 0 : 1);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/play/uno/tournaments/:id/checkin", async (req, reply) => {
    const user = userOf(req);
    if (!user) return reply.code(401).send({ error: "auth" });
    db.prepare(`UPDATE uno_entries SET checked_in = 1 WHERE tournament_id = ? AND discord_id = ?`).run(req.params.id, user.discordId);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/play/uno/tournaments/:id/start", async (req, reply) => {
    const user = userOf(req);
    const row = tournament(req.params.id);
    if (!user || !isStaff(user.discordId)) return reply.code(403).send({ error: "forbidden" });
    if (!row || row.status !== "REGISTRATION") return reply.code(409).send({ error: "closed" });
    if (row.advance_count >= row.table_size) return reply.code(400).send({ error: "advance_too_high" });
    const people = entries(row.id)
      .filter((entry) => !row.check_in || entry.checked_in)
      .map((entry) => ({ id: entry.discord_id, name: entry.display_name }));
    if (people.length < 2) return reply.code(400).send({ error: "need_two" });
    const claimed = db.prepare(`UPDATE uno_tournaments SET status = 'IN_PROGRESS', started_at = ? WHERE id = ? AND status = 'REGISTRATION'`).run(Date.now(), row.id);
    if (Number(claimed.changes) !== 1) return reply.code(409).send({ error: "closed" });
    const seated = seatRound(row, people, 0, user.discordId);
    if (seated) {
      db.prepare(`UPDATE uno_tournaments SET status = 'REGISTRATION', started_at = NULL WHERE id = ? AND status = 'IN_PROGRESS'`).run(row.id);
      return reply.code(seated.status).send({ error: seated.error });
    }
    return bracketOf(row.id);
  });

  app.post<{ Params: { id: string }; Body: { paused?: boolean } }>("/api/play/uno/tournaments/:id/pause", async (req, reply) => {
    const user = userOf(req);
    const row = tournament(req.params.id);
    if (!user || !isStaff(user.discordId)) return reply.code(403).send({ error: "forbidden" });
    if (!row || (row.status !== "IN_PROGRESS" && row.status !== "PAUSED")) return reply.code(409).send({ error: "closed" });
    const paused = req.body?.paused !== false;
    db.prepare(`UPDATE uno_tournaments SET status = ? WHERE id = ?`).run(paused ? "PAUSED" : "IN_PROGRESS", row.id);
    const tables = db.prepare(`SELECT run_id FROM uno_bracket_tables WHERE tournament_id = ? AND status = 'ACTIVE'`).all(row.id) as { run_id: string | null }[];
    for (const table of tables) if (table.run_id) setTablePaused(table.run_id, paused);
    return { ok: true, status: paused ? "PAUSED" : "IN_PROGRESS" };
  });

  app.post<{ Params: { id: string }; Body: { status?: string } }>("/api/play/uno/tournaments/:id/prize", async (req, reply) => {
    const user = userOf(req);
    if (!user || !isStaff(user.discordId)) return reply.code(403).send({ error: "forbidden" });
    const status = req.body?.status === "DELIVERED" ? "DELIVERED" : "PENDING";
    db.prepare(`UPDATE uno_tournaments SET prize_status = ? WHERE id = ?`).run(status, req.params.id);
    return { ok: true, prizeStatus: status };
  });

  app.get<{ Params: { id: string } }>("/api/play/uno/tournaments/:id", async (req, reply) => {
    const bracket = bracketOf(req.params.id);
    if (!bracket) return reply.code(404).send({ error: "not_found" });
    return bracket;
  });

  app.post<{ Params: { id: string }; Body: { pickId?: string } }>("/api/play/uno/tables/:id/pick", async (req, reply) => {
    const user = userOf(req);
    if (!user) return reply.code(401).send({ error: "auth" });
    const pick = String(req.body?.pickId || "");
    if (!pick) return reply.code(400).send({ error: "pick" });
    db.prepare(`INSERT INTO uno_fan_picks (table_run_id, discord_id, pick_id) VALUES (?, ?, ?) ON CONFLICT(table_run_id, discord_id) DO UPDATE SET pick_id = excluded.pick_id`).run(req.params.id, user.discordId, pick);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/play/uno/tables/:id/chat", async (req, reply) => {
    if (!userOf(req)) return reply.code(401).send({ error: "auth" });
    const rows = db.prepare(`SELECT id, username, body, at FROM uno_table_chat WHERE run_id = ? AND deleted = 0 ORDER BY id DESC LIMIT 40`).all(req.params.id) as {
      id: number;
      username: string;
      body: string;
      at: number;
    }[];
    return { messages: rows.reverse() };
  });

  app.post<{ Params: { id: string }; Body: { text?: string } }>("/api/play/uno/tables/:id/chat", async (req, reply) => {
    const user = userOf(req);
    if (!user) return reply.code(401).send({ error: "auth" });
    const muted = db.prepare(`SELECT 1 FROM play_chat_mutes WHERE game_id = 'uno' AND discord_id = ?`).get(user.discordId);
    if (muted) return reply.code(403).send({ error: "muted" });
    if (rateLimited(chatHits, user.discordId, 8, 10_000)) return reply.code(429).send({ error: "rate" });
    const text = String(req.body?.text || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 240);
    if (!text) return reply.code(400).send({ error: "empty" });
    db.prepare(`INSERT INTO uno_table_chat (run_id, discord_id, username, body, at, deleted) VALUES (?, ?, ?, ?, ?, 0)`).run(req.params.id, user.discordId, user.displayName, text, Date.now());
    return { ok: true };
  });

  app.post<{ Params: { id: string }; Body: { emoji?: string } }>("/api/play/uno/tables/:id/react", async (req, reply) => {
    const user = userOf(req);
    if (!user) return reply.code(401).send({ error: "auth" });
    const emoji = String(req.body?.emoji || "");
    if (!REACTIONS.includes(emoji as (typeof REACTIONS)[number])) return reply.code(400).send({ error: "reaction" });
    if (rateLimited(reactHits, user.discordId, 1, 350)) return reply.code(429).send({ error: "rate" });
    db.prepare(`INSERT INTO uno_reactions (run_id, discord_id, username, emoji, at) VALUES (?, ?, ?, ?, ?)`).run(req.params.id, user.discordId, user.displayName, emoji, Date.now());
    return { ok: true };
  });

  app.get<{ Querystring: { ids?: string } }>("/api/play/uno/badges", async (req) => badgesFor(String(req.query.ids || "").split(",")));

  app.post<{ Params: { id: string }; Body: { playerId?: string } }>("/api/play/uno/tables/:id/kick", async (req, reply) => {
    const user = userOf(req);
    if (!user) return reply.code(401).send({ error: "auth" });
    const host = db.prepare(`SELECT host_id FROM play_rooms WHERE run_id = ?`).get(req.params.id) as { host_id: string } | undefined;
    if (!isStaff(user.discordId) && host?.host_id !== user.discordId) return reply.code(403).send({ error: "forbidden" });
    const playerId = String(req.body?.playerId || "");
    if (playerId === user.discordId) return reply.code(400).send({ error: "self" });
    if (!forfeitSeat(req.params.id, playerId)) return reply.code(404).send({ error: "not_seated" });
    return { ok: true, forfeited: playerId };
  });

  app.post<{ Body: { name?: string; weekdays?: string; startTime?: string; timeZone?: string; tableSize?: number; prize?: string } }>("/api/play/uno/series", async (req, reply) => {
    const user = userOf(req);
    if (!user || !isStaff(user.discordId)) return reply.code(403).send({ error: "forbidden" });
    const sid = id();
    const weekdays = String(req.body?.weekdays || "5");
    const startTime = /^\d{1,2}:\d{2}$/.test(String(req.body?.startTime || "")) ? String(req.body?.startTime) : "20:00";
    const timeZone = String(req.body?.timeZone || "America/New_York");
    const name = String(req.body?.name || "Friday Night UNO").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || "Friday Night UNO";
    db.prepare(
      `INSERT INTO uno_series (id, name, weekdays, start_time, time_zone, table_size, max_players, turn_seconds, advance_count, check_in, prize_description, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 100, 30, 1, 0, ?, 1, ?)`,
    ).run(sid, name, weekdays, startTime, timeZone, Math.max(2, Math.min(10, Number(req.body?.tableSize) || 5)), String(req.body?.prize || "JFLO crown").slice(0, 120), Date.now());
    const opened = ensureSeries();
    return { id: sid, description: describeSeries({ weekdays, startTime, timeZone }), opened };
  });

  app.post("/api/play/uno/series/tick", async (req, reply) => {
    const user = userOf(req);
    if (!user || !isStaff(user.discordId)) return reply.code(403).send({ error: "forbidden" });
    return { started: tickAutoStart() };
  });

  if (config.devFakeLogin) {
    app.post<{ Body: { finishedGraceMs?: number; idleMs?: number } }>("/api/play/uno/dev/limits", async (req) => {
      setMatchLimits({
        ...(req.body?.finishedGraceMs != null ? { finishedGraceMs: Number(req.body.finishedGraceMs) } : {}),
        ...(req.body?.idleMs != null ? { idleMs: Number(req.body.idleMs) } : {}),
      });
      return { ok: true };
    });
    app.post<{ Body: { id?: string } }>("/api/play/uno/dev/playout", async (req) => ({ winnerId: playOutMatch(String(req.body?.id || "")) }));
    app.post("/api/play/uno/dev/sweep", async () => {
      sweepMatches();
      return { ok: true };
    });
    app.post<{ Body: { id?: string } }>("/api/play/uno/dev/tick", async (req) => {
      runMatchClock(String(req.body?.id || ""));
      return { ok: true };
    });
    app.post<{ Body: { id?: string } }>("/api/play/uno/dev/expire", async (req) => ({ ok: expireMatchClock(String(req.body?.id || "")) }));
    app.post<{ Body: { id?: string } }>("/api/play/uno/dev/abandon", async (req) => {
      abandonMatch(String(req.body?.id || ""));
      return { ok: true };
    });
    app.post<{ Body: { count?: number } }>("/api/play/uno/dev/simulate", async (req) => {
      const result = simulateCrowd(Number(req.body?.count) || 4);
      const tid = id();
      db.prepare(
        `INSERT INTO uno_tournaments (id, name, status, table_size, max_players, turn_seconds, advance_count, check_in, prize_description, prize_status, champion_id, champion_name, created_at, finished_at, mode)
         VALUES (?, 'Stress test', 'COMPLETED', 5, ?, 30, 1, 0, '', 'PENDING', ?, ?, ?, ?, 'SIMULATION')`,
      ).run(tid, result.players, result.championId, result.champion, Date.now(), Date.now());
      return result;
    });
  }
}
