import { ELSE_HANDLE, conditionHandle } from "@/lib/agentflow/nodes";
import { modelConfig, templateEdge, templateNode, type FlowTemplate } from "@/lib/agentflow/templates";

/** Only one read-only query gets through; the output is the request body, or a REFUSED note for the writer. */
const READ_ONLY_CHECK = `// $input is the writer's JSON: {"sql": "..."}
let sql = "";
try { sql = String(JSON.parse($input).sql || ""); } catch (error) { sql = ""; }
sql = sql.trim().replace(/;\\s*$/, "");
const writes = /\\b(insert|update|delete|merge|upsert|drop|alter|create|truncate|grant|revoke|call|exec|execute|copy|vacuum|lock|attach|pragma)\\b/i;
if (!/^(select|with)\\b/i.test(sql) || sql.includes(";") || writes.test(sql)) {
  return "REFUSED: only one read-only SELECT query is allowed. The query was: " + (sql || "(empty)");
}
return JSON.stringify({ query: sql });`;

export const sqlAgentTemplate: FlowTemplate = {
  id: "builtin-sql-agent",
  name: "Ask your database in plain words",
  description: "Turns a question into one read-only SQL query, runs it through your HTTPS query endpoint, and explains the result. A failing query goes back to be fixed, with the error, up to twice. Before running: describe your tables in the Write SQL step, and set the endpoint URL in Run the query. The endpoint receives {\"query\": \"...\"} and should connect to the database as a read-only user. A failed query can come back as any error status, or as a response with an \"error\" field.",
  usecases: ["data", "sql"],
  builtIn: true,
  flowData: {
    nodes: [
      templateNode("start-1", "start", "Start", 0, 240, { ephemeralMemory: true, flowState: [{ key: "lastAttempt", value: "" }] }),
      templateNode("llm-1", "llm", "Write SQL", 340, 240, modelConfig("You write one read-only SQL query (SELECT or WITH) that answers the question. Never change data. Use only these tables:\n\n(Describe your tables and columns here, for example: orders(id, customer_id, total, created_at))", {
        inputMessage: "Question: {{ question }}{{ $flow.state.lastAttempt }}",
        memory: false,
        structuredOutput: [{ key: "sql", type: "string", description: "One read-only SQL query" }],
      })),
      templateNode("customFunction-1", "customFunction", "Read-only check", 680, 240, {
        inputVariables: [],
        code: READ_ONLY_CHECK,
        updateFlowState: [{ key: "lastAttempt", value: "\n\nYour last query was refused. Write a different one.\n{{ output }}" }],
      }),
      templateNode("condition-1", "condition", "Refused?", 1020, 240, { conditions: [{ type: "string", value1: "{{ input }}", operation: "startsWith", value2: "REFUSED" }] }),
      templateNode("loop-1", "loop", "Try again", 1360, 60, { loopBackTo: "llm-1", maxLoopCount: 2 }),
      templateNode("http-1", "http", "Run the query", 1360, 400, {
        method: "POST", url: "", headers: "{}", queryParams: [], bodyType: "json", body: "{{ input }}", responseType: "json", errorResponses: "continue",
        updateFlowState: [{ key: "lastAttempt", value: "\n\nYour last attempt failed. Fix the query.\nRequest: {{ input }}\nDatabase reply: {{ output }}" }],
      }),
      templateNode("condition-2", "condition", "Database error?", 1700, 400, { conditions: [{ type: "string", value1: "{{ input }}", operation: "contains", value2: "\"error\"" }] }),
      templateNode("loop-2", "loop", "Fix and retry", 2040, 240, { loopBackTo: "llm-1", maxLoopCount: 2 }),
      templateNode("llm-2", "llm", "Explain the result", 2040, 560, modelConfig("Answer the question from the query result in plain words. Mention the numbers that matter. If the result is empty, say so.", { inputMessage: "Question: {{ question }}\n\nQuery result:\n{{ input }}", memory: false })),
      templateNode("directReply-1", "directReply", "Give up", 2380, 60, { message: "I could not get a working query for this question. Try asking it another way, or check the table description in the Write SQL step." }),
    ],
    edges: [
      templateEdge("start-1", "llm-1"),
      templateEdge("llm-1", "customFunction-1"),
      templateEdge("customFunction-1", "condition-1"),
      templateEdge("condition-1", "loop-1", conditionHandle(0)),
      templateEdge("condition-1", "http-1", ELSE_HANDLE),
      templateEdge("http-1", "condition-2"),
      templateEdge("condition-2", "loop-2", conditionHandle(0)),
      templateEdge("condition-2", "llm-2", ELSE_HANDLE),
      templateEdge("loop-1", "directReply-1"),
      templateEdge("loop-2", "directReply-1"),
    ],
    viewport: { x: 10, y: 20, zoom: 0.45 },
  },
};
