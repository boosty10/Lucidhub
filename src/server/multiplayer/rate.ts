// Drops extra room messages. It never removes a player from the table.
// A rejected attempt is not stored, so one burst cannot extend the window.

const hits = new Map<string, number[]>();
const EVICT_AFTER_MS = 60_000;

function evict(now: number) {
  for (const [key, stamps] of hits) {
    const last = stamps[stamps.length - 1] ?? 0;
    if (now - last > EVICT_AFTER_MS) hits.delete(key);
  }
}

export function allowMessage(key: string, max = 8, windowMs = 3_000, now = Date.now()) {
  evict(now);
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= max) {
    if (recent.length === 0) hits.delete(key);
    else hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

export function rateKeyCount() {
  return hits.size;
}

export function forgetMessageKey(key: string) {
  hits.delete(key);
}

export function resetMessageRates() {
  hits.clear();
}
