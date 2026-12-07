# Jflo Hub

Jflo Hub is the event desk for your games. Admins create events, attach prizes, and the Discord bot DMs winners when an event ends. Players sign in with the same Discord account to join games the hub hosts itself.

Duck Race is the first hosted game: customize a duck, wait in a lobby, and race a shared seed. UNO is the second: the JFLO-UNO rules engine, played in hub rooms with the same Discord login. Poker Night and other external sites still connect through the contract in `INTEGRATION.md`.

Setup lives in `SETUP.md`. New hosted games are described in `docs/ADDING_A_GAME.md`.

## Run

```
npm install
npm run dev
```

The dashboard is at http://localhost:5174 while developing, and at http://localhost:3100 after `npm start`. Duck Race is at `/ducks`. UNO is at `/play/uno` with shared login and integrated tournaments. JFLO Estates · Monopoly is at `/play/monopoly`: 2–6 humans or bots share one screen, with the supplied local engine, seating, and browser history. It needs no additional service or configuration. See `games/monopoly/README.md` for its rules and checks.

Copy `.env.example` to `.env`. Never commit `.env` or `data/hub.db`.

## Hosted games

| | |
| --- | --- |
| Sign-in | Discord OAuth, one session cookie (`hub_sid`). `ADMIN_DISCORD_IDS` gates the dashboard and grants the Duck Race admin role. |
| Duck Race | `/ducks`, `/ducks/lobby`, `/ducks/race/:id`, `/ducks/admin` |
| UNO | `/play/uno`, `/play/uno/lobby`, `/play/uno/run/:id`. No extra env vars. `DEV_FAKE_LOGIN=1` opens `/auth/dev` for a local table. |
| Staff | Owner (`OWNER_DISCORD_ID`), admins from `ADMIN_DISCORD_IDS` (defaults to `275422867259260929` and `356910723906928641`), and mods. The admin link is server-checked and hidden from players. |
| Anti-alt | Salted IP HMAC (`IP_HASH_SALT`), signed device cookie, minimum account age, CSRF on hosted-game writes, login rate limit. |
| Remove | Drops a player from the lobby only. Nobody is banned or kicked from Discord. |
