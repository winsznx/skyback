import { DOCS } from "@/lib/docs";
import { measuredTable } from "@/lib/proof";
import { DocBlocks } from "@/components/doc-render";

export const metadata = { title: "Docs" };

export default function DocsIndex() {
  const page = DOCS[0]!;
  return (
    <>
      <h1>{page.title}</h1>
      <p className="t-lead secondary">{page.summary}</p>
      <DocBlocks blocks={page.blocks} measured={measuredTable().rows} />
    </>
  );
}
