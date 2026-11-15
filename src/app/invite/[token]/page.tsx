import type { Metadata } from "next";
import { InviteAccept } from "@/components/invite-accept";

export const metadata: Metadata = { title: "Join a workspace · Agent Creator", robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  return <InviteAccept token={(await params).token} />;
}
