import type { GameModule } from "../../src/server/platform/types.ts";

const configured = process.env.UNO_PUBLIC_URL?.trim();
let externalUrl: string | undefined;
if (configured) {
  const url = new URL(configured);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("UNO_PUBLIC_URL must use HTTP or HTTPS");
  externalUrl = url.href;
}
const separateService = () => ({ error: "UNO runs on its tournament site. Open it from Games to register or play.", status: 409 });
const uno: GameModule = {
  manifest: {
    id: "uno", name: "UNO Tournament", icon: "cards",
    description: "Play live UNO, win your table, and advance through the tournament bracket.",
    minPlayers: 2, maxPlayers: 5, skeleton: !externalUrl, externalUrl,
    homeLabel: "Tournament site", settings: [],
  },
  seed: () => 0, onLobbyStart: separateService, createRun: separateService,
};
export default uno;
