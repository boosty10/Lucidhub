# JFLO Estates

Hosted inside Jflo Hub at `/play/monopoly`. Start the hub normally (`npm install`, then `npm start` from the repository root), sign in with Discord, and choose **JFLO Estates · Monopoly** in Games or `/play`. No extra service, environment variables, CDN, or dependencies are needed. Create a local table, seat 2–6 humans/bots, and start. Room codes simulate a local room; this is not online multiplayer. Leaving or refreshing the table discards the active game. Completed-game history stays in this browser's local storage, separate from hub prizes and online leaderboards.

`server.ts` registers the game automatically. `public/` contains all runtime assets. The HTML base URL keeps scripts, styles, and the supplied logo working from home, lobby, and run URLs. Shared hub starts are rejected because the supplied engine has no synchronized server state; start from the game's own seating screen.

The board's **Manage estates → Show every address** list provides full-size address names and controls, including on small screens. Select an owned address to build, sell, mortgage, or redeem it. Color marks beside each player summarize their holdings.

## Checks

```sh
node --check games/monopoly/public/game.js
npm run test:monopoly
```

The dependency-free sanity script runs the real engine inside a VM with a minimal DOM and a virtual clock. It verifies board/deck counts, rents, building balance, hotels, mortgages, liquidation, bankruptcy, jail, movement cards, and completed 2/4/6-bot games. This does not replace browser rendering or interaction testing. Browser verification was unavailable in the build environment because Chrome's required socket operations were blocked.

## Scope choices

- Sealed auctions among the other players for declined purchases and unowned addresses passed during forward movement. The supplied engine includes this behavior.
- Local rooms only. Completed-game browser history; no active-game persistence or multiplayer server.
- Unlimited buildings; no finite house/hotel stock. No trading or mortgage-transfer surcharge. Existing mortgages remain on assets transferred to a creditor.
- Games end after 400 completed turns if multiple players remain. Highest net worth wins; ties use seating order. Net worth is cash plus unmortgaged liquidation value and half building cost.
- VIP Lounge does not distribute tax payments.

Debug hooks: `JFLO.state`, `JFLO.startQuickGame(4)`, `JFLO.setSpeed(4)`. Additional deterministic test helpers live in `JFLO.rules`.
