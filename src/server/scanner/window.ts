// The scan window is read in the configured time zone, never in the process one. Hour precision only.

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function localParts(date: Date, timeZone: string): LocalParts & { minute: number; second: number } {
  const out: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { year: out.year!, month: out.month!, day: out.day!, hour: out.hour!, minute: out.minute!, second: out.second! };
}

/** Local wall clock minus UTC, in ms, at that instant. */
function offsetMs(instant: number, timeZone: string): number {
  const whole = instant - (((instant % 1000) + 1000) % 1000);
  const p = localParts(new Date(whole), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole;
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

export function isInWindow(now: Date, startHour: number, endHour: number, timeZone: string): boolean {
  if (startHour === endHour) return false;
  const { hour } = localParts(now, timeZone);
  return startHour < endHour ? hour >= startHour && hour < endHour : hour >= startHour || hour < endHour;
}

/** Local date on which the window containing `now` started: a window crossing midnight belongs to its starting night. */
export function batchKey(now: Date, startHour: number, endHour: number, timeZone: string): string {
  const { year, month, day, hour } = localParts(now, timeZone);
  const afterMidnightPart = startHour > endHour && hour < endHour;
  return afterMidnightPart ? isoDate(year, month, day - 1) : isoDate(year, month, day);
}

/** UTC instant of `hour`:00 on a local date. A skipped hour gives the first instant after the gap; a repeated hour gives its first occurrence. */
function localToUtc(year: number, month: number, day: number, hour: number, timeZone: string): number {
  const asUtc = Date.UTC(year, month - 1, day, hour);
  let utc = asUtc - offsetMs(asUtc, timeZone);
  utc = asUtc - offsetMs(utc, timeZone);
  // A repeated hour: the hour before maps to the same wall clock time.
  const earlier = utc - 3600_000;
  if (localParts(new Date(earlier), timeZone).hour === hour) return earlier;
  return utc;
}

/** The next time the window opens, strictly after `now`. */
export function nextWindowStart(now: Date, startHour: number, timeZone: string): Date {
  const { year, month, day } = localParts(now, timeZone);
  for (let add = 0; add <= 2; add++) {
    const d = new Date(Date.UTC(year, month - 1, day + add));
    const candidate = localToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), startHour, timeZone);
    if (candidate > now.getTime()) return new Date(candidate);
  }
  throw new Error('No window start found');
}
