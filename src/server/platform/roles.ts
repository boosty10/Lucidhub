import { config } from "../config.ts";
import { listStoredStaff, storedStaffRole } from "./store.ts";
import type { StaffRole } from "./types.ts";

export type { StaffRole };

const ACTIONS = [
  "start",
  "pause",
  "stop",
  "restart",
  "lock",
  "cap",
  "randomize",
  "kick",
  "look",
  "settings",
  "title",
  "staff",
  "history",
  "audit",
  "security",
  "seed",
] as const;

export type StaffAction = (typeof ACTIONS)[number];

export function ownerId(): string {
  return config.ownerDiscordId || [...config.adminDiscordIds][0] || "";
}

export function roleOf(id: string): StaffRole {
  const who = String(id);
  if (who && who === ownerId()) return "owner";
  if (config.adminDiscordIds.has(who) || storedStaffRole(who) === "admin") return "admin";
  if (storedStaffRole(who) === "mod") return "mod";
  return "player";
}

export function isStaff(id: string): boolean {
  return roleOf(id) !== "player";
}

export function isAdmin(id: string): boolean {
  const role = roleOf(id);
  return role === "owner" || role === "admin";
}

export function isHubAdmin(id: string): boolean {
  return config.adminDiscordIds.has(String(id));
}

export function can(id: string, action: StaffAction): boolean {
  const role = roleOf(id);
  const adminish = role === "owner" || role === "admin";
  const staff = role !== "player";
  switch (action) {
    case "start":
    case "pause":
    case "stop":
    case "restart":
    case "cap":
    case "randomize":
    case "settings":
    case "title":
      return adminish;
    case "staff":
      return role === "owner";
    case "lock":
    case "kick":
    case "look":
    case "history":
    case "audit":
    case "security":
    case "seed":
      return staff;
    default:
      return false;
  }
}

export function capsFor(id: string): StaffAction[] {
  return ACTIONS.filter((action) => can(id, action));
}

export function staffRoster() {
  const seen = new Set<string>();
  const list: { id: string; role: StaffRole; source: string }[] = [];
  const add = (id: string, source: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    list.push({ id, role: roleOf(id), source });
  };
  add(ownerId(), "env-owner");
  for (const id of config.adminDiscordIds) add(id, "env");
  for (const row of listStoredStaff()) add(row.discordId, "stored");
  return list;
}
