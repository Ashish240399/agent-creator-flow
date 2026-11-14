import { modelConfig, templateEdge, templateNode, type FlowTemplate } from "@/lib/agentflow/templates";

export const structuredExtractionTemplate: FlowTemplate = {
  id: "builtin-structured-extraction",
  name: "Extract fields from text",
  description: "Turns a free-text message, such as a contact form or an email, into JSON with a name, an email address, a topic and an urgency flag. Change the fields to suit your data.",
  usecases: ["extraction", "data"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: true, flowState: [] }),
      templateNode("llm-1", "llm", "Extract", 340, 240, modelConfig("Read the message and fill in each field. Use an empty string when a value is not given. Do not guess email addresses.", {
        memory: false,
        structuredOutput: [
          { key: "name", type: "string", description: "The sender's name" },
          { key: "email", type: "string", description: "The sender's email address" },
          { key: "topic", type: "enum", enumValues: "sales,support,other", description: "What the message is about" },
          { key: "urgent", type: "boolean", description: "True when the sender asks for a fast answer" },
        ],
      })),
    ],
    edges: [templateEdge("start-1", "llm-1")],
    viewport: { x: 120, y: 60, zoom: 1 },
  },
};
