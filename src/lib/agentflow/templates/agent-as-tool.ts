import { ELSE_HANDLE, conditionHandle } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, TEMPLATE_MODEL, type FlowTemplate } from "@/lib/agentflow/templates";

export const agentAsToolTemplate: FlowTemplate = {
  id: "builtin-agent-as-tool",
  name: "Call a specialist flow when needed",
  description: "A lead agent decides whether a question needs a specialist. If so, it asks another of your flows and builds the answer on that reply; otherwise it answers itself. Before running: pick the specialist flow in Ask the specialist, and say what it knows in the decision step.",
  usecases: ["multi-agent", "delegation"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: false, flowState: [] }),
      templateNode("conditionAgent-1", "conditionAgent", "Need the specialist?", 340, 240, {
        ...TEMPLATE_MODEL,
        inputMessage: "{{ question }}",
        instructions: "You decide whether a question should go to a specialist.",
        scenarios: ["The question needs the specialist (edit this to say what the specialist knows, for example: our contracts and their clauses)"],
      }),
      templateNode("executeFlow-1", "executeFlow", "Ask the specialist", 680, 80, { flowId: "", inputMessage: "{{ question }}" }),
      templateNode("llm-1", "llm", "Answer with its help", 1020, 80, modelConfig("Answer the person's question. A specialist has replied; build on its reply, keep its facts, and make the answer clear and complete.", { inputMessage: "Question: {{ question }}\n\nThe specialist replied:\n{{ input }}" })),
      templateNode("agent-1", "agent", "Answer directly", 680, 400, modelConfig("You are a helpful assistant. Answer clearly and concisely.", { inputMessage: "{{ question }}", knowledgeMode: "context", returnSources: true, topK: 5 })),
    ],
    edges: [
      templateEdge("start-1", "conditionAgent-1"),
      templateEdge("conditionAgent-1", "executeFlow-1", conditionHandle(0)),
      templateEdge("conditionAgent-1", "agent-1", ELSE_HANDLE),
      templateEdge("executeFlow-1", "llm-1"),
    ],
    viewport: { x: 40, y: 20, zoom: 0.8 },
  },
};
