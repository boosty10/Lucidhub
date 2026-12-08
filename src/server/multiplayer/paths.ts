/** Colyseus room sockets live under the hub's existing /play proxy. Lobby sockets stay on /play/ws. */
export function isColyseusUpgrade(url: string | undefined) {
  const path = (url || "").split("?")[0] ?? "";
  return /^\/play\/realtime\/[A-Za-z0-9_-]{4,32}\/[A-Za-z0-9_-]{4,32}$/.test(path);
}

export const REALTIME_PREFIX = "/play/realtime";
