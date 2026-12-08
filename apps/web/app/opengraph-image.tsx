import { ogImage } from "@/lib/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Skyback: the refund is covered in the same payment, or the sale doesn't go through.";

export default function OpengraphImage() {
  return ogImage("Free if it hits 35°C (95°F).", "skyback  covered in the same payment");
}
