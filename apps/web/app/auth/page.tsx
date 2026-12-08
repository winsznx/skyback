import { redirect } from "next/navigation";

// Sign-in lives inside the workspace so a session lands where the merchant was going.
export default function Auth() {
  redirect("/app");
}
