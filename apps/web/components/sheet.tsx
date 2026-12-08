"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { IconCross } from "./icons";

/** Right drawer on desktop, bottom sheet on phones (CSS decides). */
export function Sheet({ open, onOpenChange, title, children, kind = "drawer", description }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: React.ReactNode; kind?: "drawer" | "dialog" }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className={kind} aria-describedby={description ? "sheet-desc" : undefined}>
          <Dialog.Title className="t-h3" style={{ paddingRight: 40 }}>{title}</Dialog.Title>
          {description ? <Dialog.Description id="sheet-desc" className="t-small secondary" style={{ marginTop: 6 }}>{description}</Dialog.Description> : null}
          <Dialog.Close className="sheet-close" aria-label="Close"><IconCross /></Dialog.Close>
          <div style={{ marginTop: 20 }}>{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
