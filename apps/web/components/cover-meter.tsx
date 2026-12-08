import type { CoverView } from "@/lib/types";
import { money } from "@/lib/format";
import { utcString } from "@/lib/time";
import { Tip } from "./tip";

/**
 * Cover meter (0.6.3). The first line is always full: the program refuses any sale that
 * would leave a refund uncovered. The second line is the one that can run out.
 */
export function CoverMeter({ cover, currency }: { cover: CoverView; currency: string }) {
  const open = cover.liabilityOpen === null ? null : BigInt(cover.liabilityOpen);
  const yes = cover.yesBalance === null ? null : BigInt(cover.yesBalance);
  const covered = open === null || yes === null ? null : yes < open ? yes : open;
  const pct = open === null || covered === null ? 0 : open === 0n ? 100 : Number((covered * 10000n) / open) / 100;
  const room = cover.roomBps;
  const stamp = `Read at ${utcString(cover.stamp.readAt)}${cover.stamp.slot ? `, slot ${cover.stamp.slot.toLocaleString("en-US")}` : ""}`;
  return (
    <div className="meter" aria-label="Refund cover">
      <div className="meter-head">
        <span className="t-label secondary">Refunds covered</span>
        <Tip content={<>{`Promised ${money(cover.liabilityOpen, 6)} ${currency}`}<br />{`Cover held ${money(cover.yesBalance, 6)}`}<br />{stamp}</>}>
          <span className="mono">{covered === null ? "Unknown" : open === 0n ? "No refunds owed yet" : `${money(covered)} of ${money(open)}`}</span>
        </Tip>
      </div>
      <div className="meter-track" role="img" aria-label={covered === null ? "Refunds covered: Unknown" : `Refunds covered: ${pct}%`}>
        <span className="meter-fill" style={{ width: `${covered === null ? 0 : pct}%` }} />
      </div>
      <div className="meter-room" aria-hidden="true">
        <span style={{ width: `${room === null ? 0 : Math.max(0, Math.min(100, room / 100))}%` }} />
      </div>
      <div className="meter-sub">
        <span className="t-label muted">Room for new sales</span>
        <Tip content={<>{`Cover available at or below the cost limit: ${money(cover.capacity)} ${currency}`}<br />{stamp}</>}>
          <span className="mono muted">{room === null ? "Unknown" : `${(room / 100).toFixed(0)}%`}</span>
        </Tip>
      </div>
    </div>
  );
}
