"use client";

import { useState } from "react";
import { IconCheck, IconCopy } from "./icons";

export function CopyButton({ value, label = "Copy", className = "btn btn-secondary btn-sm" }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        navigator.clipboard.writeText(value).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1600);
          },
          () => setDone(false),
        );
      }}
    >
      {done ? <IconCheck size={16} /> : <IconCopy size={16} />}
      <span aria-live="polite">{done ? "Copied" : label}</span>
    </button>
  );
}
