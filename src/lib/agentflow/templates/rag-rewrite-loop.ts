import { ELSE_HANDLE, conditionHandle } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, TEMPLATE_MODEL, type FlowTemplate } from "@/lib/agentflow/templates";

export const ragRewriteLoopTemplate: FlowTemplate = {
  id: "builtin-rag-rewrite-loop",
  name: "Answer from documents, retry on miss",
  description: "Searches a document store, checks whether the passages actually answer the question, and if not rewrites the question and searches again, up to twice. Pick your document store in the Retriever before running it.",
  usecases: ["knowledge", "rag"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: false, flowState: [] }),
      templateNode("retriever-1", "retriever", "Retriever", 340, 240, { storeIds: [], query: "{{ input }}", topK: 5, outputFormat: "text" }),
      templateNode("conditionAgent-1", "conditionAgent", "Relevant?", 680, 240, {
        ...TEMPLATE_MODEL,
        inputMessage: "Question: {{ question }}\n\nPassages:\n{{ input }}",
        scenarios: ["The passages contain what is needed to answer the question"],
      }),
      templateNode("agent-1", "agent", "Answer", 1020, 80, modelConfig("Answer the question using only the passages you are given. Say which passage each fact comes from. If they do not cover something, say so.", { knowledgeMode: "context", returnSources: true, topK: 5 })),
      templateNode("llm-1", "llm", "Rewrite question", 1020, 400, modelConfig("Rewrite the user's question as a better search query for a document search: add likely keywords and synonyms, drop filler. Output only the query.", { inputMessage: "{{ question }}", memory: false })),
      templateNode("loop-1", "loop", "Search again", 1360, 400, { loopBackTo: "retriever-1", maxLoopCount: 2 }),
      templateNode("directReply-1", "directReply", "Nothing found", 1700, 400, { message: "I could not find this in the documents I have. Try asking in a different way, or contact the team directly." }),
    ],
    edges: [
      templateEdge("start-1", "retriever-1"),
      templateEdge("retriever-1", "conditionAgent-1"),
      templateEdge("conditionAgent-1", "agent-1", conditionHandle(0)),
      templateEdge("conditionAgent-1", "llm-1", ELSE_HANDLE),
      templateEdge("llm-1", "loop-1"),
      templateEdge("loop-1", "directReply-1"),
    ],
    viewport: { x: 20, y: 20, zoom: 0.6 },
  },
};
