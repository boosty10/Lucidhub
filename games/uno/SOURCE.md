# UNO source

The rules engine in `logic/` comes from [boosty10/JFLO-UNO](https://github.com/boosty10/JFLO-UNO) commit `660c80e3f998938251783407b612f45b551412e6` (`main`, 2026-10-08, "Update route.ts").

Vendored files:

- `logic/types.ts` from `src/lib/uno/types.ts`
- `logic/deck.ts` from `src/lib/uno/deck.ts`
- `logic/engine.ts` from `src/lib/uno/engine.ts`

Imports were adjusted for this repo (`import type`, `.ts` extensions) so the file compiles under the hub's TypeScript settings. The deal is wrapped in the hub's match seed so the opening hands follow that seed. Play, draw, pass, stack, UNO, and catch are the original functions.

The table layout, card drawing, and synthesized sounds come from the same commit (`UnoGame.tsx`, `UnoCard.tsx`, `sounds.ts`, and the `jflo-*` rules in `globals.css`). That commit draws cards in CSS. The PNG files under `public/cards/` are not what the table renders.

Tournaments, brackets, check-in, pause, prizes, fan picks, reactions, spectator watch, and table chat use `uno_*` tables created in `games/uno/tournament.ts`, in the same `CREATE TABLE IF NOT EXISTS` style as the rest of the hub. Login, staff (`ADMIN_DISCORD_IDS`), chat mutes, and the leaderboard stay on the hub.

Not brought over, because they ban or block a person rather than one table: `banned`, `blockedDiscordIds`, the block list, and raw IP logs. Also not brought over: JFLO-UNO's own Discord login codes and its winner webhook. Prize delivery stays on the hub's existing prize flow. The tournament row only tracks whether the prize is pending or delivered. A seat forfeit only skips that seat's turns in that one game. Recurring series are opened by the hub clock. The 200-player stress run exists only when `DEV_FAKE_LOGIN=1`.
