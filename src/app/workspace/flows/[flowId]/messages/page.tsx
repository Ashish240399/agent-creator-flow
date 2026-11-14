import type { Metadata } from "next";
import { MessagesViewer } from "@/components/messages-viewer";

export const metadata: Metadata = { title: "Conversations · Agent Creator" };

type Props = { params: Promise<{ flowId: string }> };

export default async function FlowMessagesPage({ params }: Props) {
  const { flowId } = await params;
  return <MessagesViewer flowId={flowId} />;
}
