import { ELSE_HANDLE, conditionHandle } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, type FlowTemplate } from "@/lib/agentflow/templates";

export const agentHandoffTemplate: FlowTemplate = {
  id: "builtin-agent-handoff",
  name: "Front desk with handoff",
  description: "A front-desk agent answers what it can. When a request is beyond it, it hands the conversation to a specialist agent with a short note on why, and the specialist replies. Edit the front desk's limits to match your rules.",
  usecases: ["support", "handoff"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: false, flowState: [] }),
      templateNode("agent-1", "agent", "Front desk", 340, 240, modelConfig("You are the front desk. Answer general questions about opening hours, orders and accounts yourself.\n\nHand off anything beyond you: refunds above 100 euros, legal questions, and account security. To hand off, reply with exactly one line: HANDOFF: followed by a short reason. Do not answer those yourself.", { knowledgeMode: "context", returnSources: true, topK: 5 })),
      templateNode("condition-1", "condition", "Handed off?", 680, 240, { conditions: [{ type: "string", value1: "{{ input }}", operation: "startsWith", value2: "HANDOFF" }] }),
      templateNode("agent-2", "agent", "Specialist", 1020, 80, modelConfig("You are a senior specialist who handles cases the front desk passes on: refunds, legal questions and account security. Reply to the customer directly, using the front desk's note for context. Never mention the handoff mechanics.", { inputMessage: "Customer's message: {{ question }}\n\nNote from the front desk: {{ input }}", knowledgeMode: "context", returnSources: true, topK: 5 })),
      templateNode("directReply-1", "directReply", "Front desk reply", 1020, 400, { message: "{{ input }}" }),
    ],
    edges: [
      templateEdge("start-1", "agent-1"),
      templateEdge("agent-1", "condition-1"),
      templateEdge("condition-1", "agent-2", conditionHandle(0)),
      templateEdge("condition-1", "directReply-1", ELSE_HANDLE),
    ],
    viewport: { x: 40, y: 20, zoom: 0.8 },
  },
};
