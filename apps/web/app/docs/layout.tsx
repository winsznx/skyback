import { PublicPage } from "@/components/chrome";
import { DocsRail } from "@/components/docs-rail";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <PublicPage current="docs">
      <div className="docs">
        <DocsRail />
        <article className="prose">{children}</article>
      </div>
    </PublicPage>
  );
}
