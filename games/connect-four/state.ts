import { schema, t, type SchemaType } from "@colyseus/schema";

// Shared by the Colyseus room and the 3D client. No assets, no secrets.
export const ConnectFourState = schema(
  {
    phase: t.string().default("playing"),
    turn: t.uint8().default(1),
    winnerSeat: t.uint8().default(0),
    roomCode: t.string().default(""),
    runId: t.string().default(""),
    cells: t.array("uint8"),
    seat1: t.string().default(""),
    seat2: t.string().default(""),
    name1: t.string().default(""),
    name2: t.string().default(""),
    moveCount: t.uint16().default(0),
    rematch1: t.boolean().default(false),
    rematch2: t.boolean().default(false),
    spectators: t.uint8().default(0),
  },
  "ConnectFourState",
);

export type ConnectFourState = SchemaType<typeof ConnectFourState>;
