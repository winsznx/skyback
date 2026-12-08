"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { DOCS } from "@/lib/docs";

export function DocsRail() {
  const path = usePathname();
  return (
    <nav className="docs-rail" aria-label="Docs">
      {DOCS.map((d) => (
        <Link key={d.slug} href={`/docs/${d.slug}`} aria-current={path === `/docs/${d.slug}` || (path === "/docs" && d.slug === "start") ? "page" : undefined}>{d.title}</Link>
      ))}
    </nav>
  );
}
