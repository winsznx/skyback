import { llmsIndex } from "@/lib/llms";

export const dynamic = "force-static";

export function GET() {
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  return new Response(llmsIndex(origin), { headers: { "content-type": "text/plain; charset=utf-8" } });
}
