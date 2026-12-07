// Drops extra room messages. It never removes a player from the table.

const hits = new Map<string, number[]>();

export function allowMessage(key: string, max = 8, windowMs = 3_000, now = Date.now()) {
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  recent.push(now);
  hits.set(key, recent);
  return recent.length <= max;
}

export function forgetMessageKey(key: string) {
  hits.delete(key);
}

export function resetMessageRates() {
  hits.clear();
}
