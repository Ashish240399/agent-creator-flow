import { modelConfig, templateEdge, templateNode, type FlowTemplate } from "@/lib/agentflow/templates";

const researcher = templateNode("agent-1", "agent", "Research one part", 40, 110, modelConfig("You research one sub-question of a larger question. Give the facts that answer it, how sure you are, and what is still unknown. Use attached tools or document stores when you have them.", { memory: false, knowledgeMode: "context", returnSources: true, topK: 5 }));

export const deepResearchTemplate: FlowTemplate = {
  id: "builtin-deep-research",
  name: "Research a question in parts",
  description: "Splits a broad question into a few focused sub-questions, researches them at the same time, then writes a single report from the findings. Attach a search tool or a document store to the research step to ground it in sources.",
  usecases: ["research", "reports"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: true, flowState: [] }),
      templateNode("llm-1", "llm", "Plan sub-questions", 340, 240, modelConfig("Break the question into 3 to 5 focused sub-questions that together cover it. Each must make sense on its own.", {
        inputMessage: "{{ question }}",
        memory: false,
        structuredOutput: [{ key: "questions", type: "array", description: "3 to 5 self-contained sub-questions" }],
      })),
      { ...templateNode("iteration-1", "iteration", "Research each part", 680, 120, { arrayInput: "{{ llm-1.output.questions }}", parallel: true }), width: 460, height: 280 },
      { ...researcher, parentId: "iteration-1" },
      templateNode("llm-2", "llm", "Write the report", 1240, 240, modelConfig("Write a clear report that answers the question from the findings. Start with a short answer, then the details for each part, and end with what is still uncertain. Do not add facts that are not in the findings.", {
        inputMessage: "Question: {{ question }}\n\nFindings, one per sub-question:\n{{ input }}",
        memory: false,
        maxTokens: 2400,
      })),
    ],
    edges: [
      templateEdge("start-1", "llm-1"),
      templateEdge("llm-1", "iteration-1"),
      templateEdge("iteration-1", "llm-2"),
    ],
    viewport: { x: 20, y: 40, zoom: 0.7 },
  },
};
