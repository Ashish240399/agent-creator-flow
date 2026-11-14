import { ELSE_HANDLE, conditionHandle } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, TEMPLATE_MODEL, type FlowTemplate } from "@/lib/agentflow/templates";

export const supportRouterTemplate: FlowTemplate = {
  id: "builtin-support-router",
  name: "Support desk router",
  description: "Reads each message, decides whether it is about billing or a technical problem, and hands it to an agent briefed for that topic. Anything else gets a polite request for more detail.",
  usecases: ["support", "routing"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: false, flowState: [] }),
      templateNode("conditionAgent-1", "conditionAgent", "Which topic?", 340, 240, {
        ...TEMPLATE_MODEL,
        inputMessage: "{{ input }}",
        instructions: "You sort customer messages for a support desk.",
        scenarios: ["A question about a bill, payment, refund or subscription", "A technical problem: something is broken, slow or giving an error"],
      }),
      templateNode("agent-1", "agent", "Billing help", 680, 80, modelConfig("You help customers with billing: invoices, payments, refunds and plan changes. Be precise about what you can and cannot change, and ask for an invoice number when you need one.", { knowledgeMode: "context", returnSources: true, topK: 5 })),
      templateNode("agent-2", "agent", "Technical support", 680, 240, modelConfig("You are a patient technical support engineer. Ask for the exact error and the steps that led to it, then suggest one fix at a time.", { knowledgeMode: "context", returnSources: true, topK: 5 })),
      templateNode("directReply-1", "directReply", "Ask for detail", 680, 400, { message: "Thanks for getting in touch. Could you tell me a little more, for example whether this is about a bill or about something not working?" }),
    ],
    edges: [
      templateEdge("start-1", "conditionAgent-1"),
      templateEdge("conditionAgent-1", "agent-1", conditionHandle(0)),
      templateEdge("conditionAgent-1", "agent-2", conditionHandle(1)),
      templateEdge("conditionAgent-1", "directReply-1", ELSE_HANDLE),
    ],
    viewport: { x: 40, y: 0, zoom: 0.8 },
  },
};
