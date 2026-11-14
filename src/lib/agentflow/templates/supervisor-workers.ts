import { ELSE_HANDLE, conditionHandle } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, TEMPLATE_MODEL, type FlowTemplate } from "@/lib/agentflow/templates";

const WORK_SO_FAR = "Task: {{ question }}\n\nWork done so far:{{ $flow.state.work }}";

export const supervisorWorkersTemplate: FlowTemplate = {
  id: "builtin-supervisor-workers",
  name: "Supervisor with two workers",
  description: "A supervisor reads the task and the work done so far, then hands the next step to a researcher or a writer, round after round, until the answer is ready. Each worker gets at most three turns, so a run always ends.",
  usecases: ["multi-agent", "research"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: true, flowState: [{ key: "work", value: "" }] }),
      templateNode("conditionAgent-1", "conditionAgent", "Supervisor", 340, 240, {
        ...TEMPLATE_MODEL,
        inputMessage: WORK_SO_FAR,
        instructions: "You manage a researcher and a writer. Decide who should work next. When the work so far already answers the task well, choose neither.",
        scenarios: ["The researcher should gather or check facts next", "The writer should draft or improve the answer next"],
      }),
      templateNode("agent-1", "agent", "Researcher", 680, 60, modelConfig("You are the researcher on a small team. Find and check the facts the task still needs. Report them as short notes, not a finished answer.", { inputMessage: WORK_SO_FAR, memory: false, knowledgeMode: "context", returnSources: true, topK: 5, updateFlowState: [{ key: "work", value: "{{ $flow.state.work }}\n\nResearcher:\n{{ output }}" }] })),
      templateNode("loop-1", "loop", "Back to supervisor", 1020, 60, { loopBackTo: "conditionAgent-1", maxLoopCount: 2 }),
      templateNode("agent-2", "agent", "Writer", 680, 420, modelConfig("You are the writer on a small team. Turn the notes so far into a clear answer to the task, or improve the current draft. Use only facts in the notes.", { inputMessage: WORK_SO_FAR, memory: false, knowledgeMode: "context", returnSources: true, topK: 5, updateFlowState: [{ key: "work", value: "{{ $flow.state.work }}\n\nWriter:\n{{ output }}" }] })),
      templateNode("loop-2", "loop", "Back to supervisor", 1020, 420, { loopBackTo: "conditionAgent-1", maxLoopCount: 2 }),
      templateNode("llm-1", "llm", "Deliver the answer", 1360, 240, modelConfig("You present a team's finished work. Give the person the final answer to their task, based on the latest draft and notes. Output only the answer.", { inputMessage: WORK_SO_FAR, memory: false })),
    ],
    edges: [
      templateEdge("start-1", "conditionAgent-1"),
      templateEdge("conditionAgent-1", "agent-1", conditionHandle(0)),
      templateEdge("conditionAgent-1", "agent-2", conditionHandle(1)),
      templateEdge("conditionAgent-1", "llm-1", ELSE_HANDLE),
      templateEdge("agent-1", "loop-1"),
      templateEdge("agent-2", "loop-2"),
      templateEdge("loop-1", "llm-1"),
      templateEdge("loop-2", "llm-1"),
    ],
    viewport: { x: 20, y: 20, zoom: 0.65 },
  },
};
