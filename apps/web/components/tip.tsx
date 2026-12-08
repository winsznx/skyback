"use client";

import * as Tooltip from "@radix-ui/react-tooltip";

/** Hover and focus detail, used for exact chain numbers and their slot. */
export function Tip({ content, children }: { content: React.ReactNode; children: React.ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={150}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span tabIndex={0} style={{ cursor: "help" }}>{children}</span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            sideOffset={8}
            style={{ background: "var(--brand)", color: "#fff", padding: "8px 10px", borderRadius: 10, fontSize: 12, lineHeight: "16px", maxWidth: 280, boxShadow: "var(--shadow-floating)", zIndex: 90, fontFamily: "var(--font-mono), monospace" }}
          >
            {content}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
