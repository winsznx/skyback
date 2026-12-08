import { notFound } from "next/navigation";
import { DOCS, docBySlug } from "@/lib/docs";
import { measuredTable } from "@/lib/proof";
import { DocBlocks } from "@/components/doc-render";

export function generateStaticParams() {
  return DOCS.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const d = docBySlug(slug);
  return d ? { title: d.title, description: d.summary } : { title: "Docs" };
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = docBySlug(slug);
  if (!page) notFound();
  return (
    <>
      <h1>{page.title}</h1>
      <p className="t-lead secondary">{page.summary}</p>
      <DocBlocks blocks={page.blocks} measured={measuredTable().rows} />
    </>
  );
}
