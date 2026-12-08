import Link from "next/link";
import { PublicPage, Unavailable } from "@/components/chrome";

export default function NotFound() {
  return (
    <PublicPage>
      <Unavailable title="Not found." body="This page does not exist." action={<Link className="btn btn-secondary" href="/">Go to the live promotion</Link>} />
    </PublicPage>
  );
}
