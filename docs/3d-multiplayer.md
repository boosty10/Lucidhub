# Adding a 3D multiplayer game

Connect Four (`games/connect-four`) is the reference. It is marked `beta: true`, so staff see it on the hub and everyone else only reaches it from a direct link. Remove `beta` when it should sit on the public games grid. The 3D code is a separate Vite build. The dashboard bundle does not import it.

No new environment variables. Colyseus listens on the hub's existing port.

## 1. Client scene

Shared pieces live in `src/stage/`:

- `GameStage` is the canvas: camera, lights, a dark JFLO look, bloom, a DPR cap of 1.5, and a reduced-effects path (no bloom, no physics) for phones, `prefers-reduced-motion`, save-data, or `?fx=0`.
- `PhysicsStage` wraps `@react-three/rapier`. Skip it when effects are reduced and tween the piece instead.
- `PlayingCard`, `Chip`, and `ConnectBoard` / `DiscMesh` are procedural. Do not load models or HDRIs from a CDN.

Register the scene in `src/stage/games` by adding a dynamic import in `src/stage/main.tsx`. The game page only needs:

```html
<div id="jflo-stage" data-game="your-game"></div>
<script type="module" src="/play/stage/mount.js"></script>
```

`npm run build` (and `npm run dev`) writes that file to `dist/stage`. The browser client is `@colyseus/sdk` 0.18, the same generation as the server. `useRoom` in `src/stage/net/useRoom.ts` joins with the Discord cookie already on the page. Pass the hub room code, uppercased:

```ts
const { snap, send } = useRoom("your_room", code);
send("drop", { col: 3 });
```

## 2. Colyseus room

Add `games/<id>/room.ts`. Extend `Room`, and authenticate with the hub session only:

```ts
static async onAuth(_token: string, _options: unknown, context: AuthContext) {
  const session = sessionFromCookieHeader(context.headers.get("cookie") ?? undefined);
  if (!session) throw new ServerError(401, "Sign in with Discord first.");
  return { discordId: session.discordId, username: session.username };
}
```

Call `registerGameRoom` from the module's `server.ts`. The hub attaches one Colyseus server inside `buildApp` and defines each room once, filtered by the hub room `code`. Matchmaking accepts `joinOrCreate` and `reconnect` only, at `POST /play/realtime/matchmake/<method>/<room>`. `joinOrCreate` is keyed by the hub room code, so one table is one room. The dev server already proxies `/play`, including websockets.

Inside the room:

- Treat every message as untrusted. Validate the seat, the turn, and the payload. Copy the result into the schema yourself.
- Rate-limit with `allowMessage`. Drop the extra message. Do not disconnect someone for sending too fast, and do not add a ban or kick list.
- `onLeave`: call `allowReconnection(client, 20)` unless they left on purpose (`CloseCode.CONSENTED`).
- Anyone signed in who is not one of the seats is a spectator. Spectators receive state and cannot move.
- Seats come from the hub run (`findRun`), not from whoever connected first.

## 3. Hub room, Live Now, results

Create and join with the existing routes: `POST /api/play/<id>/rooms` and `POST /api/play/<id>/rooms/join`. Room codes come from the hub generator. On this branch every code starts with `DUCK-`. That function is shared with Duck Race; leave it alone so it can merge with the UNO work, which gives each game its own prefix.

Register a starter with `registerTableStart`. The host calls `POST /api/play/<id>/table/:code/start` (CSRF, same as every other play write). The starter should call `startRoster` with `casual: false` for a real match so `recordResults` lands on the leaderboard. Pass `roomCode` so the row stays tied to the table.

When the server decides the game is over, call `recordResults` with the winner's roster name. A draw has no champion: finish the event with an empty champion so nobody is given a win. When the Colyseus room disposes, set that `play_rooms` row to `ended`. Live Now only lists `open` and `running` rows, and only for games the viewer is allowed to see. A beta game shows there for staff.

`onLobbyStart` should reject a roster that is not exactly the seats you play. The browser never supplies the roster.

## 4. Run it

```
npm install
npm run dev
```

Sign in at http://localhost:3100/auth/dev?id=1001&next=/play/connect-four (and id `1002` in another browser profile). Open a table, join with the code, start, and drop discs. The same pages are on port 5174 while Vite is up. `?fx=0` forces the lighter renderer.

```
npm test
npm run typecheck
npm run build
```
