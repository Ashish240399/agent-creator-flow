import type { Metadata } from "next";
import Script from "next/script";
import { createElement } from "react";
import { readFlowConfig } from "@/lib/agentflow/flow-config";
import { can } from "@/lib/agentflow/permissions";
import { getFlowById } from "@/lib/server/flows";
import { getSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ flowId: string }> };

/** Who may open the page: anyone for a public flow without a key, and the owner for their own flows. */
async function pageAccess(flowId: string) {
  const flow = await getFlowById(flowId).catch(() => null);
  if (!flow) return { flow: null, allowed: false };
  const config = readFlowConfig(flow.config);
  const session = await getSession().catch(() => null);
  // Members who may run flows; the prediction API refuses viewers the same way.
  const owner = session?.workspaceId === flow.workspaceId && can(session.role, "flows:run");
  return { flow, config, allowed: owner || (config.isPublic && !config.apiKeyId) };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { flow, config, allowed } = await pageAccess((await params).flowId);
  const title = flow && allowed ? config?.chatbot.title || flow.name : "Chat";
  return { title: `${title} | Agent Creator`, robots: { index: false } };
}

export default async function ChatbotPage({ params }: Props) {
  const { flowId } = await params;
  const { flow, allowed } = await pageAccess(flowId);

  if (!flow || !allowed) {
    return (
      <main className="grid min-h-dvh place-items-center bg-background p-6 text-center text-foreground">
        <div className="max-w-sm">
          <h1 className="text-lg font-semibold">This chat is not available</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {flow
              ? "The owner has not made this flow public. A flow with an API key can only be embedded with that key."
              : "No flow has this ID."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-dvh flex-col bg-background p-0 sm:p-6">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        {createElement("agentstudio-chatbot", { "flow-id": flowId, mode: "full", style: { flex: 1, minHeight: 0 } })}
      </div>
      <Script src="/agentstudio.js" strategy="afterInteractive" />
    </main>
  );
}
