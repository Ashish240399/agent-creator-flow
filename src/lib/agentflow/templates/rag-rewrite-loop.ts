import { ELSE_HANDLE, conditionHandle } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, TEMPLATE_MODEL, type FlowTemplate } from "@/lib/agentflow/templates";

export const ragRewriteLoopTemplate: FlowTemplate = {
  id: "builtin-rag-rewrite-loop",
  name: "Answer from documents, retry on miss",
  description: "Searches a document store and checks whether the passages actually answer the question. If not, it rewrites the search, avoiding queries already tried, and looks again, up to twice. Pick your document store in the Retriever before running it.",
  usecases: ["knowledge", "rag"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: false, flowState: [{ key: "tried", value: "" }] }),
      templateNode("retriever-1", "retriever", "Retriever", 340, 240, { storeIds: [], query: "{{ input }}", topK: 5, outputFormat: "text", updateFlowState: [{ key: "tried", value: "{{ $flow.state.tried }}\n- {{ input }}" }] }),
      templateNode("conditionAgent-1", "conditionAgent", "Relevant?", 680, 240, {
        ...TEMPLATE_MODEL,
        inputMessage: "Question: {{ question }}\n\nPassages:\n{{ input }}",
        scenarios: ["The passages contain what is needed to answer the question"],
      }),
      templateNode("agent-1", "agent", "Answer", 1020, 80, modelConfig("Answer the question using only the passages you are given. Say which passage each fact comes from. If they do not cover something, say so.", { knowledgeMode: "context", returnSources: true, topK: 5 })),
      templateNode("loop-1", "loop", "Tries left?", 1020, 400, { loopBackTo: "llm-1", maxLoopCount: 2 }),
      templateNode("llm-1", "llm", "Rewrite search", 340, 480, modelConfig("Rewrite the user's question as a better search query for a document search: add likely keywords and synonyms, drop filler, and do not repeat a query already tried. Output only the query.", { inputMessage: "Question: {{ question }}\n\nSearches already tried, none of which found an answer:{{ $flow.state.tried }}", memory: false })),
      templateNode("directReply-1", "directReply", "Nothing found", 1360, 400, { message: "I could not find this in the documents I have. Try asking in a different way, or contact the team directly." }),
    ],
    edges: [
      templateEdge("start-1", "retriever-1"),
      templateEdge("retriever-1", "conditionAgent-1"),
      templateEdge("conditionAgent-1", "agent-1", conditionHandle(0)),
      templateEdge("conditionAgent-1", "loop-1", ELSE_HANDLE),
      templateEdge("loop-1", "directReply-1"),
      templateEdge("llm-1", "retriever-1"),
    ],
    viewport: { x: 20, y: 20, zoom: 0.6 },
  },
};
