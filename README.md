# LucidHub

LucidHub is the event desk for your games. Admins create events, attach prizes, and the Discord bot DMs winners when an event ends. Players sign in with the same Discord account to join games the hub hosts itself.

Duck Race is the first hosted game: customize a duck, wait in a lobby, and race a shared seed. Poker Night and other external sites still connect through the contract in `INTEGRATION.md`.

Setup lives in `SETUP.md`. New hosted games are described in `docs/ADDING_A_GAME.md`.

## Run

```
npm install
npm run dev
```

The dashboard is at http://localhost:5174 while developing, and at http://localhost:3100 after `npm start`. Duck Race is at `/ducks`.

Copy `.env.example` to `.env`. Never commit `.env` or `data/hub.db`.

## Hosted games

| | |
| --- | --- |
| Sign-in | Discord OAuth, one session cookie (`hub_sid`). `ADMIN_DISCORD_IDS` still gates the dashboard. |
| Duck Race | `/ducks`, `/ducks/lobby`, `/ducks/race/:id`, `/ducks/admin` |
| Staff | Owner, admin, and mod. The admin link is server-checked and hidden from players. |
| Anti-alt | Salted IP HMAC (`IP_HASH_SALT`), signed device cookie, minimum account age, CSRF on hosted-game writes, login rate limit. |
| Remove | Drops a player from the lobby only. Nobody is banned or kicked from Discord. |
