import { localString, utcString } from "@/lib/time";

/** A time in the campaign zone with the UTC value on hover. Unknown when absent. */
export function TimeText({ unix, tz, children }: { unix: number | null | undefined; tz: string; children?: React.ReactNode }) {
  if (!unix) return <span>Unknown</span>;
  return (
    <time dateTime={new Date(unix * 1000).toISOString()} title={utcString(unix)}>
      {children ?? localString(unix, tz)}
    </time>
  );
}
