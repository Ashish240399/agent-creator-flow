import { PROCEED_HANDLE, REJECT_HANDLE } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, type FlowTemplate } from "@/lib/agentflow/templates";

export const approvedReplyTemplate: FlowTemplate = {
  id: "builtin-approved-reply",
  name: "Reply with human approval",
  description: "Drafts an answer, then pauses so a person can approve it or send it back. An approved draft is finished using the reviewer's notes; a rejected one is never sent.",
  usecases: ["approval", "email"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: false, flowState: [] }),
      templateNode("llm-1", "llm", "Draft", 340, 240, modelConfig("Write a short, friendly reply to the message below. Output only the reply.", { inputMessage: "{{ question }}" })),
      templateNode("humanInput-1", "humanInput", "Review the draft", 680, 240, { description: "Check this draft before it goes out:\n\n{{ input }}", enableFeedback: true }),
      templateNode("llm-2", "llm", "Final reply", 1020, 80, modelConfig("You finish reply drafts. Apply any notes the reviewer gave, keep everything else as it is, and output only the final reply.", { inputMessage: "Draft:\n{{ llm-1.output }}\n\nReviewer notes (may be empty):\n{{ input }}" })),
      templateNode("directReply-1", "directReply", "Draft discarded", 1020, 400, { message: "The draft was not approved, so nothing was sent." }),
    ],
    edges: [
      templateEdge("start-1", "llm-1"),
      templateEdge("llm-1", "humanInput-1"),
      templateEdge("humanInput-1", "llm-2", PROCEED_HANDLE),
      templateEdge("humanInput-1", "directReply-1", REJECT_HANDLE),
    ],
    viewport: { x: 40, y: 0, zoom: 0.8 },
  },
};
