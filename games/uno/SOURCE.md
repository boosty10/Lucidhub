# UNO source

The rules engine in `logic/` comes from [boosty10/JFLO-UNO](https://github.com/boosty10/JFLO-UNO) commit `660c80e3f998938251783407b612f45b551412e6` (`main`, 2026-10-08, "Update route.ts").

Vendored files:

- `logic/types.ts` from `src/lib/uno/types.ts`
- `logic/deck.ts` from `src/lib/uno/deck.ts`
- `logic/engine.ts` from `src/lib/uno/engine.ts`

Imports were adjusted for this repo (`import type`, `.ts` extensions) so the file compiles under the hub's TypeScript settings. The deal is wrapped in the hub's match seed so the opening hands follow that seed. Play, draw, pass, stack, UNO, and catch are the original functions.

Not brought over: the Next.js site, its Discord login, the Discord bot, tournaments and brackets, the admin panel, blocklists, and bans. Jflo Hub already supplies login, rooms, and results.
