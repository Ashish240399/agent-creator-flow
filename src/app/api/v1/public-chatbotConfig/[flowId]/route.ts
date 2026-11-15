import { startFormOf } from "@/lib/agentflow/start-form";
import { uploadCapabilities } from "@/lib/agentflow/uploads";
import { errorResponse } from "@/lib/server/errors";
import { authorizeFlowRequest, FlowAccessError, preflightResponse, withHeaders } from "@/lib/server/flow-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ flowId: string }> };

export async function OPTIONS(request: Request, { params }: Context) {
  try { return await preflightResponse(request, (await params).flowId); } catch { return new Response(null, { status: 403 }); }
}

/**
 * What the agentstudio widget needs to draw itself: title, welcome message, colours, starter prompts and
 * whether feedback is on. Uses the same access rules as the prediction endpoint, so a private flow stays private.
 */
export async function GET(request: Request, { params }: Context) {
  let corsHeaders: Record<string, string> = {};
  try {
    const access = await authorizeFlowRequest(request, (await params).flowId);
    corsHeaders = access.corsHeaders;
    const { chatbot, starterPrompts, chatFeedback } = access.config;
    return Response.json({
      flowId: access.flow.id,
      title: chatbot.title || access.flow.name,
      welcomeMessage: chatbot.welcomeMessage,
      placeholder: chatbot.placeholder,
      primaryColor: chatbot.primaryColor,
      footerText: chatbot.footerText,
      footerLink: chatbot.footerLink,
      showPoweredBy: chatbot.showPoweredBy,
      launcherIconUrl: chatbot.launcherIconUrl,
      starterPrompts,
      chatFeedback,
      uploads: uploadCapabilities(access.flow.flowData, access.config.fileUpload),
      /** Set when the flow starts with a form instead of a chat message. */
      startForm: startFormOf(access.flow.flowData),
    }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof FlowAccessError) return withHeaders(errorResponse(error), error.headers);
    return withHeaders(errorResponse(error), corsHeaders);
  }
}
