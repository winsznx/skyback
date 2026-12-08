import type { CampaignQueueTag, CampaignStateView, ReceiptStatus } from "@/lib/types";
import { IconAlert, IconCheck, IconClock, IconCross, IconDash, IconPause, IconPulse } from "./icons";

type Tone = "success" | "warning" | "danger" | "accent" | "neutral" | "ink";
const icons = { check: IconCheck, clock: IconClock, cross: IconCross, dash: IconDash, alert: IconAlert, pause: IconPause, pulse: IconPulse };

export function Tag({ tone = "neutral", icon, children }: { tone?: Tone; icon?: keyof typeof icons; children: React.ReactNode }) {
  const I = icon ? icons[icon] : null;
  return (
    <span className={`tag ${tone === "neutral" ? "" : `tag-${tone}`}`}>
      {I ? <I size={14} /> : null}
      {children}
    </span>
  );
}

export const QUEUE: Record<CampaignQueueTag, { label: string; tone: Tone; icon: keyof typeof icons }> = {
  draft: { label: "Draft", tone: "neutral", icon: "dash" },
  selling: { label: "Selling", tone: "success", icon: "pulse" },
  waiting: { label: "Waiting for weather", tone: "warning", icon: "clock" },
  attention: { label: "Needs attention", tone: "danger", icon: "alert" },
  done: { label: "Done", tone: "neutral", icon: "check" },
};

export function QueueTag({ tag }: { tag: CampaignQueueTag }) {
  const q = QUEUE[tag];
  return <Tag tone={q.tone} icon={q.icon}>{q.label}</Tag>;
}

export const STATE_LABEL: Record<CampaignStateView, { label: string; tone: Tone; icon: keyof typeof icons }> = {
  draft: { label: "Draft", tone: "neutral", icon: "dash" },
  market_ready: { label: "Cover ready, not selling", tone: "accent", icon: "clock" },
  active: { label: "Selling", tone: "success", icon: "pulse" },
  paused: { label: "Paused", tone: "warning", icon: "pause" },
  sales_closed: { label: "Waiting for weather", tone: "warning", icon: "clock" },
  resolved: { label: "Weather checked", tone: "accent", icon: "check" },
  closed: { label: "Done", tone: "neutral", icon: "check" },
};

export function StateTag({ state }: { state: CampaignStateView }) {
  const s = STATE_LABEL[state];
  return <Tag tone={s.tone} icon={s.icon}>{s.label}</Tag>;
}

export const RECEIPT_TONE: Record<ReceiptStatus, { tone: Tone; icon: keyof typeof icons }> = {
  waiting: { tone: "warning", icon: "clock" },
  evidence_late: { tone: "warning", icon: "alert" },
  hit_refund_due: { tone: "success", icon: "check" },
  hit_refunded: { tone: "success", icon: "check" },
  refund_awaiting_funds: { tone: "warning", icon: "clock" },
  missed: { tone: "neutral", icon: "dash" },
  standard: { tone: "neutral", icon: "dash" },
  default_resolved: { tone: "success", icon: "check" },
};
