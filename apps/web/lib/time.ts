// Times are shown in the campaign's zone, with the zone name visible and UTC on hover.

export function zoneAbbr(unix: number, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(unix * 1000));
    return parts.find((p) => p.type === "timeZoneName")?.value ?? tz;
  } catch {
    return "UTC";
  }
}

function fmt(unix: number, tz: string, opts: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour12: false, ...opts }).format(new Date(unix * 1000));
  } catch {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour12: false, ...opts }).format(new Date(unix * 1000));
  }
}

export const weekday = (unix: number, tz: string) => fmt(unix, tz, { weekday: "long" });
export const clock = (unix: number, tz: string) => fmt(unix, tz, { hour: "2-digit", minute: "2-digit" });
export const dayMonth = (unix: number, tz: string) => fmt(unix, tz, { day: "numeric", month: "short" });

export function utcString(unix: number): string {
  return new Date(unix * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function localString(unix: number, tz: string): string {
  return `${fmt(unix, tz, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} ${zoneAbbr(unix, tz)}`;
}

/** "Saturday, 12:00 to 18:00" or across days "Sat 22:00 to Sun 04:00". */
export function windowPhrase(start: number, end: number, tz: string): string {
  const sameDay = fmt(start, tz, { year: "numeric", month: "2-digit", day: "2-digit" }) === fmt(end - 1, tz, { year: "numeric", month: "2-digit", day: "2-digit" });
  if (sameDay) return `${weekday(start, tz)}, ${clock(start, tz)} to ${clock(end, tz)}`;
  return `${fmt(start, tz, { weekday: "short" })} ${clock(start, tz)} to ${fmt(end, tz, { weekday: "short" })} ${clock(end, tz)}`;
}

export function relative(unix: number, now = Date.now() / 1000): string {
  const d = Math.round(unix - now);
  const a = Math.abs(d);
  const unit = a < 90 ? [a, "second"] : a < 5400 ? [Math.round(a / 60), "minute"] : a < 129600 ? [Math.round(a / 3600), "hour"] : [Math.round(a / 86400), "day"];
  const [n, u] = unit as [number, string];
  const s = `${n} ${u}${n === 1 ? "" : "s"}`;
  return d >= 0 ? `in ${s}` : `${s} ago`;
}
