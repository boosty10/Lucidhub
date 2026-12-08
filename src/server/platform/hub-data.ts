// Player hub read model. Numbers come from hosted games, connected games, mirrored
// events, and tournament results. Missing pieces stay empty instead of invented.

import { db } from "../db.ts";
import { listEvents } from "../events.ts";
import { listGames } from "../games.ts";
import { archive, standings } from "./features.ts";
import { lobbySnapshot } from "./lobby.ts";
import { listModules, publicPath } from "./registry.ts";
import { isAdmin, isHubAdmin, isStaff, roleOf } from "./roles.ts";
import { avatarUrl, getPlayUser, getRawSetting, setRawSetting, type PlayUser } from "./store.ts";

const HUB_SETTINGS = "_hub";

export function seasonPoints(wins: number, races: number) {
  return wins * 100 + races * 10;
}

export function setHubNotify(discordId: string, on: boolean) {
  setRawSetting(HUB_SETTINGS, `notify:${discordId}`, on ? "1" : "0");
  return on;
}

export function hubNotifyOn(discordId: string) {
  return getRawSetting(HUB_SETTINGS, `notify:${discordId}`) === "1";
}

export type GameArt = "duck" | "cards" | "wheel" | "generic";
export type GameBadge = "live" | "open" | "waiting";

export interface HubGame {
  id: string;
  name: string;
  description: string;
  href: string;
  art: GameArt;
  badge: GameBadge;
  external: boolean;
}

export interface HubEventCard {
  id: string;
  name: string;
  gameName: string;
  status: "registering" | "running";
  startTime: number | null;
  entrants: number;
  maxPlayers: number | null;
  href: string | null;
  gameHref: string | null;
}

export interface LiveItem {
  id: string;
  title: string;
  detail: string;
  href: string;
}

export interface BoardRow {
  rank: number;
  id: string;
  name: string;
  points: number;
  wins: number;
  races: number;
  avatar: string;
}

export interface HubHome {
  me: {
    id: string;
    displayName: string;
    username: string;
    avatar: string;
    role: string;
    isStaff: boolean;
    isAdmin: boolean;
    isHubAdmin: boolean;
    notify: boolean;
  };
  stats: { gamesAvailable: number; activeRooms: number; yourEntries: number; tournaments: number };
  games: HubGame[];
  live: LiveItem[];
  upcoming: HubEventCard[];
  featured: HubEventCard | null;
  pastTournaments: { id: string; title: string; game: string; at: number; champion: string | null; href: string }[];
  board: {
    total: number;
    offset: number;
    limit: number;
    rows: BoardRow[];
    you: { rank: number; points: number; wins: number; races: number } | null;
    players: number;
    totalPoints: number;
    ranked: number;
  };
  profile: {
    wins: number;
    entries: number;
    achievements: { id: string; name: string; detail: string }[];
    history: { id: string; game: string; at: number; result: string }[];
  };
  notifications: { id: string; text: string; href: string }[];
  links: { host: string | null; admin: boolean };
}

function artFor(id: string, name: string): GameArt {
  const s = `${id} ${name}`.toLowerCase();
  if (s.includes("duck")) return "duck";
  if (s.includes("wheel") || s.includes("spin")) return "wheel";
  if (s.includes("poker") || s.includes("card")) return "cards";
  return "generic";
}

function httpHref(url: string | null | undefined): string | null {
  if (!url) return null;
  return /^https?:\/\//i.test(url) ? url : null;
}

interface RoomSql {
  code: string;
  game_id: string;
  status: string;
  run_id: string | null;
}

export function hubHome(user: PlayUser, opts: { q?: string; offset?: number; limit?: number } = {}): HubHome {
  const q = String(opts.q ?? "").trim().slice(0, 40);
  const limit = Math.min(50, Math.max(1, Number(opts.limit) || 40));
  const offset = Math.max(0, Number(opts.offset) || 0);
  const needle = q.toLowerCase();
  const hit = (...parts: string[]) => !needle || parts.join(" ").toLowerCase().includes(needle);

  const staffViewer = isStaff(user.discordId);
  const hosted = listModules()
    .filter((loaded) => {
      const manifest = loaded.game.manifest;
      if (manifest.skeleton) return false;
      if (manifest.beta && !staffViewer) return false;
      return true;
    })
    .map((loaded) => {
      const id = loaded.game.manifest.id;
      return { loaded, id, path: publicPath(loaded.game), snap: lobbySnapshot(id), rows: standings(id) };
    });
  const nameByGame = new Map(hosted.map((item) => [item.id, item.loaded.game.manifest.name]));

  const rooms = db.prepare(`SELECT code, game_id, status, run_id FROM play_rooms WHERE status IN ('open', 'running')`).all() as unknown as RoomSql[];
  const mine = new Set(
    (db.prepare(`SELECT code FROM play_room_members WHERE discord_id = ?`).all(user.discordId) as { code: string }[]).map((row) => row.code),
  );

  const connected = listGames().filter((game) => game.enabled);
  const mirrored = listEvents({ limit: 100 }).filter((event) => event.status === "registering" || event.status === "running");

  const games: HubGame[] = [];
  const live: LiveItem[] = [];

  for (const item of hosted) {
    const manifest = item.loaded.game.manifest;
    const gameRooms = rooms.filter((room) => room.game_id === item.id);
    const gameEvents = mirrored.filter((event) => event.gameName === manifest.name);
    const humans = item.snap.members.some((member) => !member.bot && member.connected);
    const runningRoom = gameRooms.some((room) => room.status === "running");
    const openRoom = gameRooms.some((room) => room.status === "open");
    const badge: GameBadge = item.snap.run || runningRoom || gameEvents.some((event) => event.status === "running")
      ? "live"
      : humans || openRoom || gameEvents.some((event) => event.status === "registering")
        ? "open"
        : "waiting";
    games.push({
      id: item.id,
      name: manifest.name,
      description: manifest.description,
      href: item.path,
      art: artFor(item.id, manifest.name),
      badge,
      external: false,
    });
    if (item.snap.run && !manifest.serverResults) {
      const title = String(item.snap.settings.title || manifest.name);
      live.push({ id: item.snap.run.id, title, detail: "Tournament in progress", href: `${item.path}/race/${item.snap.run.id}` });
    }
    for (const room of gameRooms) {
      if (room.status !== "running" && room.status !== "open") continue;
      const yours = mine.has(room.code);
      if (manifest.serverResults) {
        const running = room.status === "running" && Boolean(room.run_id);
        live.push({
          id: `${item.id}-room-${room.code}`,
          title: manifest.name,
          detail: yours ? `Your room · ${room.code}` : running ? "A table is in progress" : "A table is open",
          href: running ? `${item.path}/run/${room.run_id}?code=${encodeURIComponent(room.code)}` : yours ? `${item.path}/lobby?code=${encodeURIComponent(room.code)}` : item.path,
        });
        continue;
      }
      live.push({
        id: `${item.id}-room-${live.length}`,
        title: manifest.name,
        detail: yours ? `Your room · ${room.code}` : room.status === "running" ? "A room is racing" : "A hosted room is open",
        href: yours ? `${item.path}/lobby` : item.path,
      });
    }
  }

  for (const game of connected) {
    const gameEvents = mirrored.filter((event) => event.gameId === game.id);
    const badge: GameBadge = gameEvents.some((event) => event.status === "running")
      ? "live"
      : gameEvents.some((event) => event.status === "registering")
        ? "open"
        : "waiting";
    games.push({
      id: `ext-${game.id}`,
      name: game.name,
      description: "Connected game",
      href: httpHref(game.baseUrl) ?? "/play/games",
      art: artFor(game.key, game.name),
      badge,
      external: true,
    });
  }

  for (const event of mirrored) {
    if (event.status !== "running") continue;
    if (live.some((item) => item.title === event.name)) continue;
    const href = httpHref(event.url);
    live.push({
      id: `event-${event.id}`,
      title: event.name,
      detail: `${event.gameName} · ${event.entrants} registered`,
      href: href ?? "/play/events",
    });
  }

  const upcoming: HubEventCard[] = mirrored
    .map((event) => {
      const hostedMatch = hosted.find((item) => item.loaded.game.manifest.name === event.gameName);
      return {
        id: String(event.id),
        name: event.name,
        gameName: event.gameName,
        status: event.status as "registering" | "running",
        startTime: event.startTime,
        entrants: event.entrants,
        maxPlayers: event.maxPlayers,
        href: httpHref(event.url),
        gameHref: hostedMatch?.path ?? null,
      };
    })
    .sort((a, b) => (a.startTime ?? Number.MAX_SAFE_INTEGER) - (b.startTime ?? Number.MAX_SAFE_INTEGER));

  const visibleGames = games.filter((game) => hit(game.name, game.description));
  const visibleUpcoming = upcoming.filter((event) => hit(event.name, event.gameName));
  const featured = visibleUpcoming.find((event) => event.status === "registering") ?? visibleUpcoming.find((event) => event.status === "running") ?? null;

  const byId = new Map<string, { id: string; name: string; wins: number; races: number }>();
  let yourWins = 0;
  let yourEntries = 0;
  const achievementFlags = { champion: false, streak: false, oracle: false };
  for (const item of hosted) {
    for (const row of item.rows) {
      // Seeded lobby bots use short ids (bot-1, 91000). Real Discord accounts are much longer.
      if (row.id.startsWith("bot-") || /^9\d{4,5}$/.test(row.id)) continue;
      const prev = byId.get(row.id) ?? { id: row.id, name: row.name, wins: 0, races: 0 };
      prev.wins += row.wins;
      prev.races += row.races;
      if (row.name) prev.name = row.name;
      byId.set(row.id, prev);
      if (row.id === user.discordId) {
        yourWins += row.wins;
        yourEntries += row.races;
        if (row.wins > 0) achievementFlags.champion = true;
        if (row.streak >= 2) achievementFlags.streak = true;
        if (row.races >= 5 && row.winRate >= 40) achievementFlags.oracle = true;
      }
    }
  }

  const ranked = [...byId.values()]
    .map((row) => ({ ...row, points: seasonPoints(row.wins, row.races) }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
  const youIndex = ranked.findIndex((row) => row.id === user.discordId);
  const you = youIndex >= 0 ? ranked[youIndex]! : null;
  const filtered = needle ? ranked.filter((row) => hit(row.name)) : ranked;
  const page = filtered.slice(offset, offset + limit);
  const rankOf = new Map(ranked.map((row, index) => [row.id, index + 1]));
  const boardRows: BoardRow[] = page.map((row) => {
    const account = getPlayUser(row.id);
    return {
      rank: rankOf.get(row.id) ?? 0,
      id: row.id,
      name: row.name,
      points: row.points,
      wins: row.wins,
      races: row.races,
      avatar: avatarUrl(row.id, account?.avatar ?? null),
    };
  });

  const achievements = [
    achievementFlags.champion ? { id: "champion", name: "Champion", detail: "Won a tournament race." } : null,
    achievementFlags.streak ? { id: "streak", name: "Hot streak", detail: "Won at least two races in a row." } : null,
    achievementFlags.oracle ? { id: "oracle", name: "Oracle", detail: "Five or more races with a win rate of 40% or better." } : null,
  ].filter((item): item is { id: string; name: string; detail: string } => Boolean(item));

  const safeId = user.discordId.replace(/[^0-9]/g, "");
  const history = safeId
    ? (db
        .prepare(
          `SELECT id, game_id, title, status, champion_id, casual, started_at FROM play_events
           WHERE payload_json LIKE ? ORDER BY started_at DESC LIMIT 30`,
        )
        .all(`%"id":"${safeId}"%`) as {
        id: string;
        game_id: string;
        title: string | null;
        status: string;
        champion_id: string | null;
        casual: number;
        started_at: number;
      }[])
    : [];

  const past = hosted
    .flatMap((item) =>
      archive(item.id, 8)
        .filter((row) => row.status === "completed")
        .map((row) => ({
          id: row.id,
          title: row.title || item.loaded.game.manifest.name,
          game: item.loaded.game.manifest.name,
          at: row.finishedAt ?? row.startedAt,
          champion: row.champion,
          href: `${item.path}/leaderboard`,
        })),
    )
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);

  const activeRooms =
    rooms.length +
    hosted.filter((item) => item.snap.run || item.snap.members.some((member) => !member.bot && member.connected)).length;
  const tournaments = mirrored.length + hosted.filter((item) => item.snap.run).length;
  const notify = hubNotifyOn(user.discordId);
  const notifications = notify
    ? live.slice(0, 5).map((item) => ({ id: item.id, text: `${item.title} is open`, href: item.href }))
    : [];

  const hostGame = hosted.find((item) => !item.loaded.game.manifest.beta) ?? hosted[0];
  const host = hostGame ? `${hostGame.path}/admin` : null;

  return {
    me: {
      id: user.discordId,
      displayName: user.displayName,
      username: user.username,
      avatar: avatarUrl(user.discordId, user.avatar),
      role: roleOf(user.discordId),
      isStaff: isStaff(user.discordId),
      isAdmin: isAdmin(user.discordId),
      isHubAdmin: isHubAdmin(user.discordId),
      notify,
    },
    stats: {
      gamesAvailable: games.length,
      activeRooms,
      yourEntries,
      tournaments,
    },
    games: visibleGames,
    live: live.filter((item) => hit(item.title, item.detail)).slice(0, 8),
    upcoming: visibleUpcoming,
    featured,
    pastTournaments: past.filter((row) => hit(row.title, row.game, row.champion ?? "")),
    board: {
      total: filtered.length,
      offset,
      limit,
      rows: boardRows,
      you: you ? { rank: youIndex + 1, points: you.points, wins: you.wins, races: you.races } : null,
      players: ranked.length,
      totalPoints: ranked.reduce((sum, row) => sum + row.points, 0),
      ranked: ranked.length,
    },
    profile: {
      wins: yourWins,
      entries: yourEntries,
      achievements,
      history: history.map((row) => ({
        id: row.id,
        game: row.title || nameByGame.get(row.game_id) || row.game_id,
        at: row.started_at,
        result: row.casual ? "Casual" : row.champion_id === user.discordId ? "Win" : row.status === "finished" ? "Finished" : "In progress",
      })),
    },
    notifications,
    links: { host: isStaff(user.discordId) ? host : null, admin: isHubAdmin(user.discordId) },
  };
}

export function formatWhen(ms: number | null) {
  if (!ms) return "Time to be announced";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(ms));
}

export function formatDay(ms: number) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" }).format(new Date(ms));
}

export function formatCount(n: number) {
  return new Intl.NumberFormat("en-US").format(n);
}
