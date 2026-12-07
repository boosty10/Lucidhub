// Recurring tournament clock from JFLO-UNO src/lib/series.ts @ 660c80e3.
// Staff own the series. The hub clock opens the next sign-up; it does not ban anyone.

export const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FULL_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface SeriesClock {
  weekdays: string;
  startTime: string;
  timeZone: string;
}

function partsIn(d: Date, tz: string) {
  const map = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((part) => [part.type, part.value]),
  );
  return { y: Number(map.year), m: Number(map.month), d: Number(map.day), h: Number(map.hour), mi: Number(map.minute), wd: WEEKDAY_NAMES.indexOf(String(map.weekday)) };
}

export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string) {
  let guess = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 3; i++) {
    const p = partsIn(new Date(guess), tz);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    const diff = Date.UTC(y, m - 1, d, h, mi) - shown;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

export function parseWeekdays(raw: string) {
  return [...new Set(raw.split(",").map((part) => Number(part)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
}

/** Next start strictly after `after`. */
export function nextOccurrence(series: SeriesClock, after: Date): Date | null {
  const days = new Set(parseWeekdays(series.weekdays));
  const hour = Number(series.startTime.split(":")[0]);
  const minute = Number(series.startTime.split(":")[1]);
  if (!days.size || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  for (let i = 0; i <= 8; i++) {
    const p = partsIn(new Date(after.getTime() + i * 86_400_000), series.timeZone);
    if (!days.has(p.wd)) continue;
    const at = zonedToUtc(p.y, p.m, p.d, hour, minute, series.timeZone);
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
}

export function describeSeries(series: SeriesClock) {
  const days = parseWeekdays(series.weekdays);
  const dayText = days.length === 7 ? "Every day" : days.length === 1 ? `Every ${FULL_DAYS[days[0] ?? 0]}` : `Every ${days.map((day) => WEEKDAY_NAMES[day]).join(", ")}`;
  return `${dayText} at ${series.startTime} (${series.timeZone})`;
}
