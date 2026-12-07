# Adding a hosted game

Hosted games run inside Jflo Hub. They are not the same thing as a connected game site (Poker Night uses `INTEGRATION.md` and its own process). A hosted game is a folder the hub loads at startup.

Duck Race (`games/duck-race`) is the first module. `games/example` is a skeleton you can copy. It stays off the public games list while `skeleton: true`.

## 1. Copy the skeleton

```
cp -r games/example games/chess
```

Edit `games/chess/server.ts`. The folder name can differ from the id, but the id is what shows up in `/api/play/<id>` and `/play/<id>`.

```ts
const chess: GameModule = {
  manifest: {
    id: "chess",
    name: "Chess",
    icon: "♟️",
    description: "One board, a shared clock.",
    minPlayers: 2,
    maxPlayers: 2,
    // path: "/chess",          // optional. Defaults to /play/chess
    // skeleton: true,          // hide from the games list while you build it
    homeLabel: "Play",
    settings: [
      { key: "title", label: "Title", type: "text", default: "Chess night", maxLength: 40 },
      { key: "minutes", label: "Minutes", type: "number", default: 10, min: 1, max: 180 },
    ],
  },
  onLobbyStart(ctx) {
    // Optional. Return { error, status } to refuse the start.
    // ctx.players is the server lobby only. Ignore anything the browser invented.
  },
  seed(ctx) {
    // A fairness seed. Every client receives the same number.
    return randomBytes(4).readUInt32BE(0);
  },
  createRun(ctx) {
    return {
      id: randomBytes(6).toString("hex"),
      seed: ctx.seed,
      names: ctx.players.map((player) => player.raceName),
      players: ctx.players.map((player) => ({ id: player.id, name: player.raceName })),
      title: String(ctx.settings.title),
      startedAt: Date.now(),
      paused: false,
    };
  },
};

export default chess;
```

Restart the hub. The module is registered automatically. No other file has to import it.

## 2. What you get for free

- Discord login and the `hub_sid` session. Do not add a second login.
- The anti-alt checks: salted IP HMAC, device cookie, account age, CSRF, login rate limit.
- Staff roles. Owner, admin, and mod are shared across hosted games. Dashboard access stays `ADMIN_DISCORD_IDS`.
- A lobby with presence, ready, search, filters, pagination, a pinned You card, lock, and a player cap.
- An admin panel. Game settings are rendered from `manifest.settings`. Security, staff, and the audit log are the shared tabs.
- Results history with the seed and a CSV export at `/api/play/<id>/admin/history.csv`.
- A profile. `sanitizeCosmetics` opts the game into a per-player look stored under that Discord id.

`onLobbyStart`, `seed`, and `createRun` are the only hooks required to start a match. The hub calls them in that order when an admin starts the lobby.

## 3. Pages and assets

Omit `pages` and the hub serves a generic home, lobby, and run screen.

```ts
pages: {
  home: "client/home.html",
  lobby: "client/lobby.html",
  run: "client/run.html",
},
clientEntry: "public/index.html",
```

Paths are relative to the module folder. A `public/` directory is served at `/play/<id>/assets/`. Duck Race's board is larger, so it is mounted at `/ducks/game/` and the run page loads it in an iframe. The run payload (`seed`, `names`, `looks`, settings) is what `loadHubRace` consumes. Copy that shape if your client needs the same seed on every screen.

## 4. Rules

- One row per Discord id. The lobby map is keyed by that id.
- "Remove" and "Deny" only take a player out of the lobby. Do not call the Discord API to ban or kick.
- Do not write raw IP addresses. Use the hash the security gate already stored on the flag.
- Settings the admin can change belong in `manifest.settings`, not in a new admin page.
- Keep `DEV_FAKE_LOGIN` off in production. It enables `/auth/dev` and lobby bots.

## 5. Try it

```
npm test
```

`test/play.test.ts` signs in through `/auth/dev`, saves a look, readies the lobby, starts a shared-seed run, and checks staff limits and the anti-alt rules. Point a new test at `/api/play/<id>/lobby/start` the same way.

A 3D game (Connect Four is the first) also needs a Colyseus room and a scene in the lazy stage bundle. That path is `docs/3d-multiplayer.md`.
