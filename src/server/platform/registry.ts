import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "../config.ts";
import type { GameModule } from "./types.ts";

export interface LoadedModule {
  game: GameModule;
  dir: string;
}

const modules = new Map<string, LoadedModule>();
let pending: Promise<void> | null = null;

export async function loadModules() {
  if (modules.size) return;
  if (pending) return pending;
  pending = (async () => {
    const root = resolve(ROOT, "games");
    if (!existsSync(root)) return;
    const names = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const name of names) {
      const dir = resolve(root, name);
      const server = resolve(dir, "server.ts");
      if (!existsSync(server)) continue;
      const imported = (await import(pathToFileURL(server).href)) as { default?: GameModule };
      const game = imported.default;
      if (!game?.manifest?.id) continue;
      modules.set(game.manifest.id, { game, dir });
    }
  })();
  await pending;
}

export function getModule(id: string): GameModule | undefined {
  return modules.get(id)?.game;
}

export function moduleDir(id: string): string | undefined {
  return modules.get(id)?.dir;
}

export function listModules(): LoadedModule[] {
  return [...modules.values()];
}

export function publicPath(game: GameModule): string {
  return game.manifest.path || `/play/${game.manifest.id}`;
}

export function mounts(game: GameModule): string[] {
  const primary = publicPath(game);
  const canonical = `/play/${game.manifest.id}`;
  return primary === canonical ? [primary] : [primary, canonical];
}

export function gameFromPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const clean = path.split("?")[0] ?? path;
  if (clean === "/ducks" || clean.startsWith("/ducks/")) return getModule("duck-race") ? "duck-race" : null;
  const match = clean.match(/^\/play\/([^/]+)/);
  if (!match?.[1]) return null;
  return getModule(match[1]) ? match[1] : null;
}
