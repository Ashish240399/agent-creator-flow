"use client";

import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CircleStop,
  Database,
  GitBranch,
  History,
  KeyRound,
  LayoutGrid,
  LayoutTemplate,
  LoaderCircle,
  MessageSquareText,
  FileText,
  Paperclip,
  SlidersHorizontal,
  BookmarkPlus,
  ThumbsDown,
  ThumbsUp,
  PanelLeftClose,
  Play,
  Plus,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Redo2,
  Users,
  Wrench,
  X,
  FlaskConical,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AuthDialog } from "@/components/auth-dialog";
import { FlowConfigDialog } from "@/components/flow-config-dialog";
import { SaveTemplateDialog } from "@/components/save-template-dialog";
import { DEFAULT_FLOW_CONFIG, type FlowConfig } from "@/lib/agentflow/flow-config";
import { FlowNode, nodeMetadata, statusDotClasses, type CanvasNode, type FlowNodeData, type NodeKind, type NodeRunStatus } from "@/components/flow-nodes";
import { NodeSettings, type EdgeHandleRemap } from "@/components/node-settings";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { collectFlowIssues, keyValueList, nodeConfig, type FlowIssue } from "@/lib/agentflow/nodes";
import type { FlowDefinition } from "@/lib/agentflow/types";
import { uploadCapabilities } from "@/lib/agentflow/uploads";
import { formDefinitionIssues, formQuestion, startFormOf, type FormValues } from "@/lib/agentflow/start-form";
import { StartFormView } from "@/components/start-form-view";
import { useCanvasHistory } from "@/components/use-canvas-history";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { copySelection, pasteClipboard, type Clipboard } from "@/lib/canvas-history";
import { acceptAttribute, addPendingUploads, canUpload, formatBytes, type PendingUpload } from "@/lib/upload-client";

type FlowSummary = { id: string; name: string; updatedAt?: string };
type CredentialSummary = { id: string; name: string; provider: string };
type VariableSummary = { id: string; name: string; type: "static" | "runtime" };
type StoreSummary = { id: string; name: string; chunkCount: number };
type ToolSummary = { id: string; name: string; kind: "customHttp" | "mcp" | "javascript"; selectedTools?: string[] };
type PendingAction = { id: string; type: "humanInput" | "toolApproval"; message: string; feedback: boolean; buttons: { type: "proceed" | "reject"; label: string }[]; toolCalls?: { name: string; args: Record<string, unknown> }[] };
type RunStep = { nodeId: string; label: string; nodeType: string; status: NodeRunStatus; elapsedMs?: number; output?: string; branch?: string; error?: string; usedTools?: string[]; sources?: { name: string; chunk: number }[] };
type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  steps?: RunStep[];
  executionId?: string;
  chatMessageId?: string;
  feedback?: "THUMBS_UP" | "THUMBS_DOWN";
  outcome?: "error" | "stopped";
  /** Set when the run paused for human input; cleared once answered. */
  action?: PendingAction;
  answered?: string;
  /** Suggested next questions; shown under the latest answer only. */
  followUps?: string[];
  /** What the person attached to this message, shown in the bubble. */
  attachments?: { name: string; preview?: string }[];
};
type AuthenticatedUser = { email: string };

const nodeTypes = { agentFlowNode: FlowNode };

const paletteBadgeClasses: Record<NodeKind, string> = {
  start: "bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300",
  agent: "bg-violet-500/10 text-violet-700 ring-1 ring-violet-500/20 dark:text-violet-300",
  llm: "bg-blue-500/10 text-blue-700 ring-1 ring-blue-500/20 dark:text-blue-300",
  condition: "bg-amber-500/10 text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-300",
  directReply: "bg-rose-500/10 text-rose-700 ring-1 ring-rose-500/20 dark:text-rose-300",
  customFunction: "bg-slate-500/10 text-slate-700 ring-1 ring-slate-500/20 dark:text-slate-300",
  retriever: "bg-cyan-500/10 text-cyan-700 ring-1 ring-cyan-500/20 dark:text-cyan-300",
  tool: "bg-orange-500/10 text-orange-700 ring-1 ring-orange-500/20 dark:text-orange-300",
  http: "bg-teal-500/10 text-teal-700 ring-1 ring-teal-500/20 dark:text-teal-300",
  conditionAgent: "bg-amber-500/10 text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-300",
  loop: "bg-indigo-500/10 text-indigo-700 ring-1 ring-indigo-500/20 dark:text-indigo-300",
  executeFlow: "bg-purple-500/10 text-purple-700 ring-1 ring-purple-500/20 dark:text-purple-300",
  iteration: "bg-sky-500/10 text-sky-700 ring-1 ring-sky-500/20 dark:text-sky-300",
  humanInput: "bg-pink-500/10 text-pink-700 ring-1 ring-pink-500/20 dark:text-pink-300",
  stickyNote: "bg-yellow-500/15 text-yellow-800 ring-1 ring-yellow-500/25 dark:text-yellow-200",
};

const ITERATION_SIZE = { width: 460, height: 280 };

/** React Flow needs a parent before its children in the node array. */
function parentsFirst(nodes: CanvasNode[]): CanvasNode[] {
  return [...nodes.filter((node) => !node.parentId), ...nodes.filter((node) => node.parentId)];
}

function makeNode(id: string, nodeType: NodeKind, x: number, y: number): CanvasNode {
  const labels: Record<NodeKind, string> = {
    start: "Start",
    agent: "Agent",
    llm: "LLM",
    condition: "Condition",
    directReply: "Direct Reply",
    customFunction: "Custom Function",
    retriever: "Retriever",
    tool: "Tool",
    http: "HTTP",
    conditionAgent: "Condition Agent",
    loop: "Loop",
    executeFlow: "Execute Flow",
    iteration: "Iteration",
    humanInput: "Human Input",
    stickyNote: "Note",
  };
  const config: Record<string, unknown> = {};
  if (nodeType === "start") {
    config.ephemeralMemory = false;
    config.flowState = [];
  }
  if (nodeType === "agent" || nodeType === "llm") {
    config.model = "gpt-6-luna";
    config.systemPrompt = "You are a helpful assistant. Be clear, accurate, and concise.";
    config.inputMessage = "{{ input }}";
    config.reasoningEffort = "low";
    config.maxTokens = 1200;
    config.memory = true;
    config.memoryType = "windowSize";
    config.memoryWindow = 20;
    config.provider = "openai";
  }
  if (nodeType === "agent") { config.knowledgeMode = "context"; config.returnSources = true; config.topK = 5; }
  if (nodeType === "iteration") config.arrayInput = "{{ input }}";
  if (nodeType === "stickyNote") config.text = "";
  if (nodeType === "humanInput") { config.description = "Please review the draft before it is sent:\n\n{{ input }}"; config.enableFeedback = true; }
  if (nodeType === "customFunction") { config.inputVariables = []; config.code = "// $input is the previous step's output; $flow.state, $vars and your input variables are also available.\nreturn $input.trim().toUpperCase();"; }
  if (nodeType === "directReply") config.message = "Thanks for reaching out. How can I help?";
  if (nodeType === "retriever") { config.storeIds = []; config.query = "{{ input }}"; config.topK = 5; config.outputFormat = "text"; }
  if (nodeType === "tool") { config.toolId = ""; config.arguments = "{}"; }
  if (nodeType === "http") { config.method = "GET"; config.url = ""; config.headers = "{}"; config.queryParams = []; config.bodyType = "json"; config.body = ""; config.responseType = "json"; }
  if (nodeType === "conditionAgent") { config.provider = "openai"; config.model = "gpt-6-luna"; config.scenarios = ["The user needs help with an order"]; config.inputMessage = "{{ input }}"; }
  if (nodeType === "loop") { config.loopBackTo = ""; config.maxLoopCount = 5; }
  if (nodeType === "executeFlow") { config.flowId = ""; config.inputMessage = "{{ input }}"; }
  if (nodeType === "condition") {
    config.conditions = [{ type: "string", value1: "{{ input }}", operation: "contains", value2: "urgent" }];
  }
  return {
    id,
    type: "agentFlowNode",
    position: { x, y },
    ...(nodeType === "iteration" ? { ...ITERATION_SIZE } : {}),
    data: { nodeType, label: labels[nodeType], config },
  };
}

function starterNodes(): CanvasNode[] {
  return [makeNode("start-1", "start", 100, 240), makeNode("agent-1", "agent", 440, 240)];
}

function starterEdges(): Edge[] {
  return [
    {
      id: "start-to-agent",
      source: "start-1",
      sourceHandle: "output",
      target: "agent-1",
      targetHandle: "input",
      type: "smoothstep",
      animated: true,
      style: { stroke: "#7665e8", strokeWidth: 2 },
    },
  ];
}

function flowDataFor(nodes: CanvasNode[], edges: Edge[], viewport: { x: number; y: number; zoom: number }): FlowDefinition {
  return {
    nodes: nodes.map((node) => {
      const width = node.data.nodeType === "iteration" ? node.width ?? node.measured?.width ?? ITERATION_SIZE.width : undefined;
      const height = node.data.nodeType === "iteration" ? node.height ?? node.measured?.height ?? ITERATION_SIZE.height : undefined;
      return {
        id: node.id,
        type: node.type,
        position: node.position,
        ...(node.parentId ? { parentId: node.parentId } : {}),
        ...(width && height ? { width, height } : {}),
        data: { nodeType: node.data.nodeType, label: node.data.label, config: node.data.config },
      };
    }),
    edges: edges.map(({ id, source, sourceHandle, target, targetHandle, type }) => ({
      id,
      source,
      sourceHandle,
      target,
      targetHandle,
      type,
    })),
    viewport,
  };
}

async function readEventStream(
  response: Response,
  callbacks: {
    onToken: (token: string) => void;
    onNode: (event: RunStep) => void;
    onMetadata: (data: { executionId?: string; chatMessageId?: string }) => void;
    onError: (message: string, stopped: boolean) => void;
    onAction?: (action: PendingAction) => void;
    onFollowUps?: (prompts: string[]) => void;
  },
) {
  if (!response.body) throw new Error("The prediction stream is empty.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const consumeFrame = (frame: string) => {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    try {
      const data = JSON.parse(dataLines.join("\n"));
      if (event === "token" && typeof data.token === "string") callbacks.onToken(data.token);
      if (event === "agentFlowEvent" && typeof data.nodeId === "string") callbacks.onNode(data);
      if ((event === "start" || event === "metadata") && typeof data.executionId === "string") callbacks.onMetadata(data);
      if ((event === "error" || event === "abort") && typeof data.message === "string") callbacks.onError(data.message, event === "abort");
      if (event === "action" && typeof data.id === "string") callbacks.onAction?.(data);
      if (event === "followUpPrompts" && Array.isArray(data)) callbacks.onFollowUps?.(data.filter((item: unknown): item is string => typeof item === "string").slice(0, 3));
    } catch {
      callbacks.onError("The prediction server returned an unreadable event.", false);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n/g, "\n");
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    frames.forEach(consumeFrame);
    if (done) break;
  }
  if (buffer.trim()) consumeFrame(buffer);
}

const paletteItems: { type: NodeKind; label: string; detail: string; badge: string }[] = [
  { type: "start", label: "Start", detail: "Accept a chat message", badge: "IN" },
  { type: "agent", label: "Agent", detail: "Reason and respond", badge: "AI" },
  { type: "llm", label: "LLM", detail: "Call a language model", badge: "LM" },
  { type: "condition", label: "Condition", detail: "Choose a branch", badge: "IF" },
  { type: "directReply", label: "Direct Reply", detail: "Send a fixed response", badge: "↗" },
  { type: "customFunction", label: "Custom Function", detail: "Run JavaScript in a sandbox", badge: "ƒ" },
  { type: "retriever", label: "Retriever", detail: "Search document stores", badge: "KB" },
  { type: "tool", label: "Tool", detail: "Call a custom or MCP action", badge: "TL" },
  { type: "http", label: "HTTP", detail: "Request an allowed HTTPS host", badge: "↔" },
  { type: "conditionAgent", label: "Condition Agent", detail: "Choose a branch with a model", badge: "AI" },
  { type: "loop", label: "Loop", detail: "Repeat up to a set count", badge: "↺" },
  { type: "executeFlow", label: "Execute Flow", detail: "Run another workspace flow", badge: "↗" },
  { type: "iteration", label: "Iteration", detail: "Run nodes for each item", badge: "[]" },
  { type: "humanInput", label: "Human Input", detail: "Pause for a person to approve", badge: "✋" },
  { type: "stickyNote", label: "Sticky Note", detail: "Annotate the canvas", badge: "✎" },
];

/** Restores container sizes and keeps children inside their Iteration. */
function canvasNodesFrom(saved: FlowDefinition["nodes"]): CanvasNode[] {
  return parentsFirst(saved.map((node) => {
    // Flows made through the API or imported as a bare graph may lack a label or config; the canvas reads both.
    const config = node.data.config && typeof node.data.config === "object" && !Array.isArray(node.data.config) ? node.data.config : {};
    const label = typeof node.data.label === "string" ? node.data.label : String(node.data.nodeType ?? "Step");
    const restored = { ...node, type: "agentFlowNode", data: { ...node.data, label, config } } as CanvasNode;
    if (node.parentId) restored.extent = "parent";
    if (node.width && node.height) { restored.width = node.width; restored.height = node.height; }
    return restored;
  }));
}

export function AgentBuilder() {
  const router = useRouter();
  const [nodes, setNodes] = useState<CanvasNode[]>(starterNodes);
  const [edges, setEdges] = useState<Edge[]>(starterEdges);
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>("agent-1");
  const [flowId, setFlowId] = useState<string | null>(null);
  const [flowName, setFlowName] = useState("Customer support agent");
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [credentials, setCredentials] = useState<CredentialSummary[]>([]);
  const [workspaceVariables, setWorkspaceVariables] = useState<VariableSummary[]>([]);
  const [documentStores, setDocumentStores] = useState<StoreSummary[]>([]);
  const [tools, setTools] = useState<ToolSummary[]>([]);
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [rightTab, setRightTab] = useState<"chat" | "settings">("chat");
  const [saveState, setSaveState] = useState<"preview" | "editing" | "saving" | "saved">("preview");
  const applyHistory = useCallback(({ nodes: restoredNodes, edges: restoredEdges }: { nodes: CanvasNode[]; edges: Edge[] }) => {
    setNodes(restoredNodes);
    setEdges(restoredEdges);
    setSaveState((state) => (state === "saving" ? state : "editing"));
  }, []);
  const history = useCanvasHistory(nodes, edges, applyHistory);
  const resetHistory = history.reset;
  const clipboardRef = useRef<Clipboard | null>(null);
  const [workspaceError, setWorkspaceError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const [uploadError, setUploadError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [chatBusy, setChatBusy] = useState(false);
  // Made in the browser after mount: a random ID created during render would differ between the
  // server HTML and the client, a hydration mismatch that makes React re-render the whole builder.
  const [chatId, setChatId] = useState("");
  useEffect(() => { setChatId((current) => current || crypto.randomUUID()); }, []);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [templateFlow, setTemplateFlow] = useState<{ id: string; name: string } | null>(null);
  const [savedTemplateName, setSavedTemplateName] = useState("");
  // Whether the server lets flows fall back to its own model keys (ALLOW_SERVER_MODEL_KEYS).
  const [serverModelKeys, setServerModelKeys] = useState(false);
  /** What the signed-in user's role allows in this workspace (from /api/auth/me). Signed out: preview, all allowed. */
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const canWrite = !permissions || permissions.includes("flows:write");
  const [flowConfig, setFlowConfig] = useState<FlowConfig>(DEFAULT_FLOW_CONFIG);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const flowInstanceRef = useRef<ReactFlowInstance<CanvasNode, Edge> | null>(null);

  const activeNode = useMemo(() => nodes.find((node) => node.id === selectedNodeId) ?? null, [nodes, selectedNodeId]);

  const issues = useMemo<FlowIssue[]>(() => collectFlowIssues(flowDataFor(nodes, edges, viewport), { requireCredentials: Boolean(user) && !serverModelKeys }), [nodes, edges, viewport, user, serverModelKeys]);
  const blockingIssues = issues.filter((issue) => issue.severity === "error");
  const startForm = useMemo(() => {
    const form = startFormOf(flowDataFor(nodes, edges, viewport));
    return form && !formDefinitionIssues(form).length ? form : null;
  }, [nodes, edges, viewport]);
  const capabilities = useMemo(
    () => uploadCapabilities(flowDataFor(nodes, edges, viewport), flowConfig.fileUpload ?? DEFAULT_FLOW_CONFIG.fileUpload),
    [nodes, edges, viewport, flowConfig.fileUpload],
  );
  const issueNodeIds = useMemo(() => new Set(issues.filter((issue) => issue.severity === "error").map((issue) => issue.nodeId)), [issues]);
  const displayNodes = useMemo(
    () => (checklistOpen ? nodes.map((node) => (issueNodeIds.has(node.id) ? { ...node, data: { ...node.data, hasIssue: true } } : node)) : nodes),
    [checklistOpen, nodes, issueNodeIds],
  );

  const stateKeys = useMemo(() => {
    const start = nodes.find((node) => node.data.nodeType === "start");
    return start ? keyValueList(nodeConfig(start).flowState).map((item) => item.key) : [];
  }, [nodes]);

  // Nodes that can run before the selected one, for {{ nodeId.output }} references.
  const upstreamNodes = useMemo(() => {
    if (!activeNode) return [];
    const seen = new Set<string>();
    const queue = [activeNode.id];
    while (queue.length) {
      const id = queue.shift()!;
      for (const edge of edges) {
        if (edge.target === id && !seen.has(edge.source)) {
          seen.add(edge.source);
          queue.push(edge.source);
        }
      }
    }
    return nodes
      .filter((node) => seen.has(node.id) && node.data.nodeType !== "start" && node.data.nodeType !== "condition")
      .map((node) => ({ id: node.id, label: node.data.label }));
  }, [activeNode, edges, nodes]);

  const resetChat = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setPendingUploads([]);
    setUploadError("");
    setChatId(crypto.randomUUID());
    setNodes((current) => current.map((node) => (node.data.status ? { ...node, data: { ...node.data, status: undefined } } : node)));
  }, []);

  const loadFlow = useCallback(async (id: string) => {
    const response = await fetch(`/api/flows/${encodeURIComponent(id)}`, { cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Could not open this flow.");
    const flow = result.flow;
    setFlowId(flow.id);
    setFlowName(flow.name);
    void fetch(`/api/flows/${encodeURIComponent(flow.id)}/config`, { cache: "no-store" })
      .then((configResponse) => (configResponse.ok ? configResponse.json() : null))
      .then((configResult) => setFlowConfig(configResult?.config ?? DEFAULT_FLOW_CONFIG))
      .catch(() => setFlowConfig(DEFAULT_FLOW_CONFIG));
    setNodes(canvasNodesFrom(flow.flowData.nodes));
    setEdges(flow.flowData.edges as Edge[]);
    if (flow.flowData.viewport) setViewport(flow.flowData.viewport);
    setSelectedNodeId(flow.flowData.nodes.find((node: CanvasNode) => node.data.nodeType === "agent")?.id ?? null);
    setMessages([]);
    setChatId(crypto.randomUUID());
    setSaveState("saved");
    resetHistory();
  }, [resetHistory]);

  const loadWorkspace = useCallback(async () => {
    try {
      // Read first: a failed sign-in leaves the person signed out. A failed single sign-on comes back as /?ssoError=...
      const ssoError = new URLSearchParams(window.location.search).get("ssoError");
      if (ssoError) { setWorkspaceError(`Single sign-on failed: ${ssoError}`); window.history.replaceState(null, "", "/"); }
      const sessionResponse = await fetch("/api/auth/me", { cache: "no-store" });
      if (!sessionResponse.ok) return;
      const session = await sessionResponse.json();
      setUser(session.user);
      setServerModelKeys(session.serverModelKeys === true);
      setPermissions(Array.isArray(session.permissions) ? session.permissions : null);
      const [response, credentialsResponse, variablesResponse, storesResponse, toolsResponse] = await Promise.all([
        fetch("/api/flows", { cache: "no-store" }),
        fetch("/api/credentials", { cache: "no-store" }),
        fetch("/api/variables", { cache: "no-store" }),
        fetch("/api/document-stores", { cache: "no-store" }),
        fetch("/api/tools", { cache: "no-store" }),
      ]);
      const [result, credentialResult, variableResult, storesResult, toolsResult] = await Promise.all([
        response.json().catch(() => ({})),
        credentialsResponse.json().catch(() => ({})),
        variablesResponse.json().catch(() => ({})),
        storesResponse.json().catch(() => ({})),
        toolsResponse.json().catch(() => ({})),
      ]);
      if (!response.ok) throw new Error(result.error || "Could not load your flows.");
      if (!credentialsResponse.ok) throw new Error(credentialResult.error || "Could not load workspace credentials.");
      if (!variablesResponse.ok) throw new Error(variableResult.error || "Could not load workspace variables.");
      if (!storesResponse.ok) throw new Error(storesResult.error || "Could not load document stores.");
      if (!toolsResponse.ok) throw new Error(toolsResult.error || "Could not load tools.");
      const options = result.flows as FlowSummary[];
      setCredentials(credentialResult.credentials as CredentialSummary[]);
      // Give model nodes without a key the user's own OpenAI key (a saved flow loaded next replaces these nodes).
      const ownOpenAiKey = (credentialResult.credentials as CredentialSummary[] | undefined)?.find((credential) => credential.provider === "openai");
      if (ownOpenAiKey) {
        setNodes((current) => current.map((node) => ["agent", "llm", "conditionAgent"].includes(node.data.nodeType) && !node.data.config.credentialId && (node.data.config.provider ?? "openai") === "openai"
          ? { ...node, data: { ...node.data, config: { ...node.data.config, credentialId: ownOpenAiKey.id } } }
          : node));
      }
      setWorkspaceVariables(variableResult.variables as VariableSummary[]);
      setDocumentStores(storesResult.stores as StoreSummary[]);
      setTools(toolsResult.tools as ToolSummary[]);
      // A save can finish while this list is still loading (a cold server answers slowly): keep flows saved
      // since, or the picker loses the open flow and shows its raw ID.
      setFlows((current) => [...current.filter((flow) => !options.some((option: FlowSummary) => option.id === flow.id)), ...options]);
      // Open a flow from a link such as /?flowId=... (used by the Executions and Flows screens).
      // /?new=1 starts a blank flow instead of reopening the most recent one.
      const params = new URLSearchParams(window.location.search);
      const requested = params.get("flowId");
      const initial = options.find((flow) => flow.id === requested) ?? (params.has("new") ? undefined : options[0]);
      if (initial) await loadFlow(initial.id);
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : "Could not connect to your workspace.");
    }
  }, [loadFlow]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const markEdited = useCallback(() => setSaveState((state) => (state === "saving" ? state : "editing")), []);

  const handleNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    setNodes((current) => applyNodeChanges(changes, current) as CanvasNode[]);
  }, []);

  const handleEdgesChange = useCallback((changes: EdgeChange[]) => {
    setEdges((current) => applyEdgeChanges(changes, current));
    if (changes.some((change) => change.type === "remove" || change.type === "replace")) markEdited();
  }, [markEdited]);

  const handleConnect = useCallback((connection: Connection) => {
    const handle = connection.sourceHandle ?? "";
    const branchLabel = /^condition-(\d+)$/.test(handle)
      ? `Condition ${Number(handle.split("-")[1]) + 1}`
      : handle === "else" || handle === "true" || handle === "false" || handle === "proceed" || handle === "reject" ? handle : undefined;
    setEdges((current) =>
      addEdge(
        {
          ...connection,
          id: `edge-${crypto.randomUUID()}`,
          type: "smoothstep",
          animated: true,
          label: branchLabel,
          style: { stroke: "#7665e8", strokeWidth: 2 },
        },
        // A branch handle leads to one next step; replace any earlier connection from it.
        branchLabel ? current.filter((edge) => !(edge.source === connection.source && edge.sourceHandle === connection.sourceHandle)) : current,
      ),
    );
    markEdited();
  }, [markEdited]);

  const remapSourceHandles = (remap: EdgeHandleRemap) => {
    if (!activeNode) return;
    setEdges((current) =>
      current.flatMap((edge) => {
        if (edge.source !== activeNode.id || !edge.sourceHandle) return [edge];
        const next = remap(edge.sourceHandle);
        if (next === null) return [];
        if (next === edge.sourceHandle) return [edge];
        const label = /^condition-(\d+)$/.test(next) ? `Condition ${Number(next.split("-")[1]) + 1}` : next;
        return [{ ...edge, sourceHandle: next, label }];
      }),
    );
    markEdited();
  };

  const focusNode = (nodeId?: string) => {
    if (!nodeId) return;
    const node = nodes.find((item) => item.id === nodeId);
    if (!node) return;
    setSelectedNodeId(nodeId);
    setRightTab("settings");
    void flowInstanceRef.current?.setCenter(node.position.x + 110, node.position.y + 50, { zoom: 1.1, duration: 400 });
  };

  const updateNodeLabel = (value: string) => {
    if (!activeNode) return;
    setNodes((current) => current.map((node) => node.id === activeNode.id ? { ...node, data: { ...node.data, label: value } } : node));
    markEdited();
  };

  const updateNodeConfig = (key: string, value: unknown) => {
    if (!activeNode) return;
    setNodes((current) => current.map((node) => node.id === activeNode.id
      ? { ...node, data: { ...node.data, config: { ...node.data.config, [key]: value } } }
      : node));
    markEdited();
  };

  const addNode = (kind: NodeKind) => {
    if (kind === "start" && nodes.some((node) => node.data.nodeType === "start")) return;
    const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
    // With an Iteration (or one of its children) selected, new steps go inside it.
    const container = activeNode?.data.nodeType === "iteration" ? activeNode : activeNode?.parentId ? nodes.find((node) => node.id === activeNode.parentId) : undefined;
    const nestable = container && kind !== "start" && kind !== "iteration" && kind !== "stickyNote" && kind !== "humanInput";
    let next: CanvasNode;
    if (nestable) {
      const siblings = nodes.filter((node) => node.parentId === container.id).length;
      next = { ...makeNode(id, kind, 24 + (siblings % 2) * 228, 70 + Math.floor(siblings / 2) * 110), parentId: container.id, extent: "parent" };
    } else if (kind === "iteration") {
      // Containers are large; place them below everything else so they do not cover nodes.
      const bottom = nodes.filter((node) => !node.parentId).reduce((max, node) => Math.max(max, node.position.y + (node.height ?? node.measured?.height ?? 120)), 0);
      next = makeNode(id, kind, 270, bottom + 80);
    } else {
      const slot = nodes.length;
      next = makeNode(id, kind, 270 + (slot % 2) * 250, 130 + Math.floor(slot / 2) * 170);
    }
    // Pre-select the workspace's own OpenAI key on new model nodes.
    if (kind === "agent" || kind === "llm" || kind === "conditionAgent") {
      const ownKey = credentials.find((credential) => credential.provider === "openai");
      if (ownKey) next = { ...next, data: { ...next.data, config: { ...next.data.config, credentialId: ownKey.id } } };
    }
    setNodes((current) => parentsFirst([...current, next]));
    setSelectedNodeId(id);
    setRightTab("settings");
    markEdited();
  };

  /** Copies the selected nodes (and the edges between them) for pasting into this or another flow. */
  const copyNodes = useCallback(() => {
    const copied = copySelection(nodes, edges);
    if (copied) clipboardRef.current = copied as Clipboard;
    return Boolean(copied);
  }, [nodes, edges]);

  const pasteNodes = useCallback(() => {
    const clipboard = clipboardRef.current;
    if (!clipboard) return false;
    const pasted = pasteClipboard(clipboard, (node) => `${node.data.nodeType ?? "node"}-${crypto.randomUUID().slice(0, 8)}`);
    setNodes((current) => [...current.map((node) => (node.selected ? { ...node, selected: false } : node)), ...(pasted.nodes as CanvasNode[])]);
    setEdges((current) => [...current, ...(pasted.edges as Edge[])]);
    // Pasting again places the next copies a step further on.
    clipboardRef.current = { nodes: pasted.nodes.map((node) => ({ ...node, selected: false })), edges: pasted.edges };
    setSelectedNodeId(pasted.nodes.length === 1 ? pasted.nodes[0].id : null);
    markEdited();
    return true;
  }, [markEdited]);

  // Ctrl or Cmd + Z / Shift + Z / Y / C / V on the canvas. Typing in a field keeps the browser's own behaviour.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("input, textarea, select, [contenteditable=true], [role=dialog]") || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) { if (history.undo()) event.preventDefault(); }
      else if ((key === "z" && event.shiftKey) || key === "y") { if (history.redo()) event.preventDefault(); }
      else if (key === "c" && !window.getSelection()?.toString()) { if (copyNodes()) event.preventDefault(); }
      else if (key === "v") { if (pasteNodes()) event.preventDefault(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [history, copyNodes, pasteNodes]);

  const createNewFlow = () => {
    setFlowId(null);
    setFlowConfig(DEFAULT_FLOW_CONFIG);
    setFlowName("Untitled agent");
    setNodes(starterNodes());
    setEdges(starterEdges());
    setSelectedNodeId("agent-1");
    history.reset();
    resetChat();
    setSaveState("preview");
    setWorkspaceError("");
  };

  const saveFlow = async (): Promise<string | null> => {
    if (!canWrite) {
      setWorkspaceError("You can view this workspace's flows but your role can't change or run them. Ask an admin for the Editor role.");
      return null;
    }
    if (!user) {
      setAuthOpen(true);
      return null;
    }
    setWorkspaceError("");
    setSaveState("saving");
    try {
      const response = await fetch(flowId ? `/api/flows/${encodeURIComponent(flowId)}` : "/api/flows", {
        method: flowId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: flowName, flowData: flowDataFor(nodes, edges, viewport) }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setUser(null);
        setAuthOpen(true);
        setSaveState("preview");
        return null;
      }
      if (!response.ok) throw new Error(result.error || "Could not save this flow.");
      const saved = result.flow as FlowSummary;
      setFlowId(saved.id);
      // A reload should reopen this flow, not start another blank one from /?new=1.
      window.history.replaceState(null, "", `/?flowId=${encodeURIComponent(saved.id)}`);
      setFlowName(saved.name);
      setFlows((current) => [saved, ...current.filter((flow) => flow.id !== saved.id)]);
      setSaveState("saved");
      return saved.id;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save this flow.";
      setWorkspaceError(message);
      setSaveState("editing");
      return null;
    }
  };

  /** Streams one prediction into a new assistant message. `body` is the prediction request without streaming. */
  const streamAnswer = async (savedFlowId: string, body: Record<string, unknown>, userText: string, attachments?: ChatMessage["attachments"]) => {
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", text: userText, ...(attachments?.length ? { attachments } : {}) };
    const assistantId = crypto.randomUUID();
    setMessages((current) => [...current, userMessage, { id: assistantId, role: "assistant", text: "", steps: [] }]);
    setWorkspaceError("");
    setNodes((current) => current.map((node) => (node.data.status ? { ...node, data: { ...node.data, status: undefined } } : node)));

    const patchAssistant = (patch: (message: ChatMessage) => ChatMessage) =>
      setMessages((current) => current.map((message) => (message.id === assistantId ? patch(message) : message)));

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      // The server keeps conversation memory per chatId, so no history is sent.
      const response = await fetch(`/api/v1/prediction/${encodeURIComponent(savedFlowId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, streaming: true, chatId }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.message || result.error || "The agent could not answer.");
      }
      await readEventStream(response, {
        onToken: (token) => patchAssistant((message) => ({ ...message, text: message.text + token })),
        onNode: (step) => {
          setNodes((current) => current.map((node) => (node.id === step.nodeId ? { ...node, data: { ...node.data, status: step.status } } : node)));
          patchAssistant((message) => {
            const steps = message.steps ?? [];
            const existing = steps.findIndex((item) => item.nodeId === step.nodeId);
            const next = existing >= 0 ? steps.map((item, i) => (i === existing ? step : item)) : [...steps, step];
            return { ...message, steps: next };
          });
        },
        onMetadata: ({ executionId, chatMessageId }) => patchAssistant((message) => ({ ...message, executionId: executionId ?? message.executionId, chatMessageId: chatMessageId ?? message.chatMessageId })),
        onError: (text, stopped) => patchAssistant((message) => ({ ...message, text: message.text || text, outcome: stopped ? "stopped" : "error" })),
        onAction: (action) => patchAssistant((message) => ({ ...message, text: message.text || action.message, action })),
        onFollowUps: (followUps) => patchAssistant((message) => ({ ...message, followUps })),
      });
    } catch (error) {
      const stopped = controller.signal.aborted;
      const text = stopped ? "Stopped." : error instanceof Error ? error.message : "The agent could not answer.";
      patchAssistant((message) => ({ ...message, text: message.text || text, outcome: stopped ? "stopped" : "error" }));
      if (stopped) {
        setNodes((current) => current.map((node) => (node.data.status === "INPROGRESS" ? { ...node, data: { ...node.data, status: "STOPPED" } } : node)));
      }
    } finally {
      abortRef.current = null;
      setChatBusy(false);
    }
  };

  const sendChat = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await askQuestion(draft.trim(), true);
  };

  /** Sends a question: the composer's text, or a follow-up prompt (which leaves the draft alone). */
  const askQuestion = async (question: string, fromDraft: boolean) => {
    if (!question || chatBusy) return;
    if (!user) {
      setAuthOpen(true);
      return;
    }
    if (blockingIssues.length) {
      setChecklistOpen(true);
      return;
    }
    if (messages.some((message) => message.action && !message.answered)) {
      setWorkspaceError("The flow is waiting for your answer. Choose an option on the last message first.");
      return;
    }

    setChatBusy(true);
    const savedFlowId = await saveFlow();
    if (!savedFlowId) {
      setChatBusy(false);
      return;
    }
    if (fromDraft) setDraft("");
    // Uploads the flow no longer accepts (a switch was turned off since) are dropped rather than refused.
    const uploads = pendingUploads.filter((item) => (item.upload.type === "file:full" ? capabilities.files.enabled : capabilities.images.enabled));
    setPendingUploads([]);
    setUploadError("");
    await streamAnswer(
      savedFlowId,
      { question, ...(uploads.length ? { uploads: uploads.map((item) => item.upload) } : {}) },
      question,
      uploads.map((item) => ({ name: item.upload.name, preview: item.preview })),
    );
  };

  /** Starts a run from the Start node's form. */
  const submitForm = async (values: FormValues, summary: string) => {
    if (chatBusy) return;
    if (!user) { setAuthOpen(true); return; }
    if (blockingIssues.length) { setChecklistOpen(true); return; }
    setChatBusy(true);
    const savedFlowId = await saveFlow();
    if (!savedFlowId) { setChatBusy(false); return; }
    await streamAnswer(savedFlowId, { form: values }, summary || "Form submitted");
  };

  const attachFiles = async (files: File[]) => {
    if (!files.length) return;
    const result = await addPendingUploads(files, pendingUploads, capabilities);
    setPendingUploads(result.pending);
    setUploadError(result.error);
  };

  /** Answers a paused run. The run continues from its checkpoint with the flow as it was when it paused. */
  const answerAction = async (message: ChatMessage, type: "proceed" | "reject", feedback: string) => {
    if (!flowId || !message.action || chatBusy) return;
    const label = message.action.buttons.find((button) => button.type === type)?.label ?? type;
    setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, answered: label } : item)));
    setChatBusy(true);
    const text = feedback.trim() ? `${label}: ${feedback.trim()}` : label;
    await streamAnswer(flowId, { humanInput: { type, feedback: feedback.trim() || undefined, actionId: message.action.id } }, text);
  };

  const stopChat = () => {
    abortRef.current?.abort();
    // Closing the stream stops this server instance; the abort endpoint also stops a run elsewhere.
    if (flowId) void fetch(`/api/v1/chatmessage/abort/${encodeURIComponent(flowId)}/${encodeURIComponent(chatId)}`, { method: "PUT" }).catch(() => undefined);
  };

  const openConfiguration = async () => {
    if (!user) { setAuthOpen(true); return; }
    const id = flowId ?? await saveFlow();
    if (id) setConfigOpen(true);
  };

  /** Saves the canvas first, so the template is what the person sees, then asks how to list it. */
  const openSaveAsTemplate = async () => {
    if (!user) { setAuthOpen(true); return; }
    setSavedTemplateName("");
    const id = await saveFlow();
    if (id) setTemplateFlow({ id, name: flowName });
  };

  const sendFeedback = async (message: ChatMessage, rating: "THUMBS_UP" | "THUMBS_DOWN") => {
    if (!flowId || !message.chatMessageId) return;
    setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, feedback: rating } : item)));
    const response = await fetch("/api/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatflowid: flowId, chatId, messageId: message.chatMessageId, rating }),
    }).catch(() => null);
    if (!response?.ok) {
      setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, feedback: message.feedback } : item)));
      setWorkspaceError("Feedback could not be saved.");
    }
  };

  const handleChatKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setUser(null);
    setFlows([]);
    setCredentials([]);
    setWorkspaceVariables([]);
    setDocumentStores([]);
    setTools([]);
    createNewFlow();
  };

  const saveLabel = saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Save flow";

  return (
    <main className="relative flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
      <header className="z-30 flex h-[66px] shrink-0 items-center justify-between gap-5 border-b bg-card px-5 max-[1260px]:gap-2.5 max-[1260px]:px-3 max-[720px]:h-14 max-[720px]:gap-1.5 max-[720px]:px-2">
        <div className="flex min-w-[296px] items-center gap-3 max-[1260px]:min-w-[230px] max-[1000px]:min-w-[180px] max-[720px]:min-w-0 max-[720px]:gap-2">
          <div className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Sparkles aria-hidden="true" className="size-4" />
          </div>
          <div className="whitespace-nowrap text-[17px] font-extrabold tracking-tight text-foreground max-[720px]:text-[15px]">
            agent<span className="text-primary">creator</span>
          </div>
          <div className="mx-1 h-7 w-px shrink-0 bg-border max-[1000px]:hidden" />
        <div className="flex items-center gap-2 max-[1000px]:hidden">
            <WorkspaceSwitcher signedIn={Boolean(user)} />
          </div>
          {!canWrite && <Badge className="shrink-0" title="Your role can view flows but not change or run them" variant="secondary">View only</Badge>}
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-center gap-2.5 max-[720px]:justify-start max-[720px]:gap-1">
          <span className="whitespace-nowrap text-xs text-muted-foreground max-[720px]:hidden">Agentflows</span>
          <span className="text-muted-foreground/50 max-[720px]:hidden">/</span>
          <Input
            aria-label="Flow name"
            className="h-8 min-w-[90px] max-w-[230px] border-transparent bg-transparent px-1 font-semibold shadow-none hover:border-input focus-visible:border-ring"
            onChange={(event) => { setFlowName(event.target.value); markEdited(); }}
            value={flowName}
          />
          <Badge variant="outline" className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap text-[10px] font-medium text-muted-foreground sm:inline-flex">
            <span className={cn("size-1.5 rounded-full", saveState === "saving" ? "animate-pulse bg-primary" : saveState === "editing" || saveState === "preview" ? "bg-amber-500" : "bg-emerald-500")} />
            {saveState === "saved" ? "All changes saved" : saveState === "saving" ? "Saving changes" : saveState === "editing" ? "Unsaved changes" : "Preview mode"}
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-2 max-[720px]:gap-1">
          {user ? (
            <Button className="max-w-[190px] gap-2 px-2 text-xs text-muted-foreground" onClick={signOut} title="Sign out" type="button" variant="ghost">
              <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
              <span className="truncate">{user.email}</span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
            </Button>
          ) : (
            <Button onClick={() => setAuthOpen(true)} type="button" variant="ghost">Sign in</Button>
          )}
          <Button onClick={() => void saveFlow()} disabled={saveState === "saving"} type="button" variant="outline">
            <Save aria-hidden="true" />
            <span className="hidden sm:inline">{saveLabel}</span>
            <span className="sm:hidden">Save</span>
          </Button>
          <Button onClick={() => setRightTab("chat")} type="button">
            <Play aria-hidden="true" />
            <span className="hidden sm:inline">Test flow</span>
          </Button>
          <Button aria-label="Save as template" className="max-[720px]:hidden" disabled={saveState === "saving"} onClick={() => void openSaveAsTemplate()} size="icon" title="Save as template: reuse this flow from Templates" type="button" variant="ghost">
            <BookmarkPlus aria-hidden="true" />
          </Button>
          <Button aria-label="Configuration" className="max-[720px]:hidden" onClick={() => void openConfiguration()} size="icon" title="Configuration: API key, domains, rate limit, overrides and API code" type="button" variant="ghost">
            <SlidersHorizontal aria-hidden="true" />
          </Button>
          <ThemeToggle />
        </div>
      </header>

      {!user && (
        <div className="flex min-h-[38px] shrink-0 items-center gap-2.5 border-b border-primary/10 bg-primary/5 px-5 text-xs text-muted-foreground max-[720px]:min-h-11 max-[720px]:px-2.5 max-[720px]:py-1.5">
          <Sparkles aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <span><strong className="font-semibold text-primary">Preview workspace</strong> — edit the canvas now. Sign in and configure MongoDB and OpenAI to save and run it.</span>
          <Button className="ml-auto shrink-0 px-1 text-xs" onClick={() => setAuthOpen(true)} type="button" variant="link">
            Set up workspace <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      )}

      {savedTemplateName && (
        <div className="absolute top-[112px] left-1/2 z-40 flex min-h-9 max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-emerald-500/30 bg-card px-3 py-2 text-xs shadow-lg" role="status">
          <span className="min-w-0 [overflow-wrap:anywhere]">Saved &ldquo;{savedTemplateName}&rdquo; as a template.</span>
          <Link className="shrink-0 font-medium text-primary hover:underline" href="/workspace/templates">Open Templates</Link>
          <Button aria-label="Dismiss message" className="ml-1 size-6 shrink-0" onClick={() => setSavedTemplateName("")} size="icon" type="button" variant="ghost">
            <X aria-hidden="true" />
          </Button>
        </div>
      )}

      {workspaceError && (
        <div className="absolute top-[112px] left-1/2 z-40 flex min-h-9 -translate-x-1/2 items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 shadow-lg dark:text-amber-200" role="status">
          <span className="grid size-4 place-items-center rounded-full bg-amber-500/20 font-bold">!</span>
          {workspaceError}
          <Button aria-label="Dismiss message" className="ml-1 size-6" onClick={() => setWorkspaceError("")} size="icon" type="button" variant="ghost">
            <X aria-hidden="true" />
          </Button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[64px_248px_minmax(340px,1fr)_354px] max-[1260px]:grid-cols-[56px_220px_minmax(300px,1fr)_320px] max-[1000px]:grid-cols-[52px_205px_minmax(260px,1fr)] max-[720px]:grid-cols-[45px_minmax(0,1fr)]">
        <nav aria-label="Main navigation" className="flex min-h-0 flex-col items-center gap-2 border-r bg-card py-4 max-[720px]:gap-1.5 max-[720px]:py-2.5">
          <Button aria-label="Flows" className="bg-primary/10 text-primary" onClick={() => router.push("/workspace/flows")} size="icon" title="All flows" type="button" variant="ghost">
            <LayoutGrid aria-hidden="true" />
          </Button>
          <Button aria-label="Templates" onClick={() => router.push("/workspace/templates")} size="icon" title="Start from a template" type="button" variant="ghost">
            <LayoutTemplate aria-hidden="true" />
          </Button>
          <Button aria-label="Credentials and variables" onClick={() => router.push("/workspace/resources")} size="icon" title="Credentials and variables" type="button" variant="ghost">
            <KeyRound aria-hidden="true" />
          </Button>
          <Button aria-label="Document stores" onClick={() => router.push("/workspace/document-stores")} size="icon" title="Document stores" type="button" variant="ghost">
            <Database aria-hidden="true" />
          </Button>
          <Button aria-label="Tools" onClick={() => router.push("/workspace/tools")} size="icon" title="Tools" type="button" variant="ghost">
            <Wrench aria-hidden="true" />
          </Button>
          <Button aria-label="Assistants" onClick={() => router.push("/workspace/assistants")} size="icon" title="Assistants" type="button" variant="ghost">
            <Bot aria-hidden="true" />
          </Button>
          <Button aria-label="Evaluations" onClick={() => router.push("/workspace/evaluations")} size="icon" title="Evaluations: run a flow over a dataset and score it" type="button" variant="ghost">
            <FlaskConical aria-hidden="true" />
          </Button>
          <Button aria-label="Team" onClick={() => router.push("/workspace/team")} size="icon" title="Team and workspaces" type="button" variant="ghost">
            <Users aria-hidden="true" />
          </Button>
          <Button aria-label="Executions" onClick={() => router.push(flowId ? `/workspace/executions?flowId=${encodeURIComponent(flowId)}` : "/workspace/executions")} size="icon" title="Executions" type="button" variant="ghost">
            <History aria-hidden="true" />
          </Button>
          <div className="flex-1" />
          <Button aria-label="Settings" size="icon" title="Settings" type="button" variant="ghost">
            <Settings aria-hidden="true" />
          </Button>
          <div className="grid size-8 place-items-center rounded-full border-2 border-primary/10 bg-primary/10 text-xs font-semibold text-primary">
            {user?.email?.slice(0, 1).toUpperCase() ?? "A"}
          </div>
        </nav>

        <aside className="flex min-h-0 flex-col overflow-y-auto border-r bg-card p-4 max-[1260px]:px-3.5 max-[720px]:absolute max-[720px]:top-[99px] max-[720px]:bottom-[27px] max-[720px]:left-[45px] max-[720px]:z-20 max-[720px]:w-[min(220px,calc(100vw-45px))] max-[720px]:shadow-xl">
          <div className="mb-5 flex items-start justify-between">
            <div>
              <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground">BUILD</p>
              <h1 className="mt-1 text-lg font-semibold tracking-tight">Agentflow</h1>
            </div>
            <Button aria-label="Collapse node library" size="icon-sm" title="Collapse node library" type="button" variant="ghost">
              <PanelLeftClose aria-hidden="true" />
            </Button>
          </div>

          <div className="grid gap-2 border-b pb-5">
            <Label className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground" htmlFor="flow-select">YOUR FLOWS</Label>
            <Select
              onValueChange={(value) => {
                if (value === "__new") createNewFlow();
                else if (typeof value === "string") void loadFlow(value).catch((error) => setWorkspaceError(error.message));
              }}
              value={flowId ?? "__new"}
            >
              <SelectTrigger className="h-9 w-full bg-background text-xs font-medium" id="flow-select">
                {/* Labels come from the lists here, not from items the menu has registered, so a just-saved flow shows its name. */}
                <SelectValue>{(value: string) => (value === "__new" || value === flowId ? flowName : flows.find((flow) => flow.id === value)?.name ?? flowName)}</SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem value="__new">{flowId ? "＋ New agent flow" : flowName}</SelectItem>
                {flows.map((flow) => <SelectItem key={flow.id} value={flow.id}>{flow.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button className="h-8 justify-start border border-dashed border-primary/25 bg-primary/[0.03] text-primary hover:bg-primary/10" onClick={createNewFlow} type="button" variant="outline">
              <Plus aria-hidden="true" />
              New flow
            </Button>
          </div>

          <div className="mb-2 mt-5 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground">
            <span>AGENTFLOW NODES</span>
            <Badge variant="secondary">{paletteItems.length}</Badge>
          </div>
          <div className="grid gap-1">
            {paletteItems.map((item) => {
              const startExists = item.type === "start" && nodes.some((node) => node.data.nodeType === "start");
              return (
                <Button
                  className="group h-auto w-full justify-start gap-2.5 rounded-xl px-2 py-2.5 text-left hover:bg-accent/60"
                  disabled={startExists}
                  key={item.type}
                  onClick={() => addNode(item.type)}
                  type="button"
                  variant="ghost"
                >
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg text-[10px] font-bold", paletteBadgeClasses[item.type])}>
                    {item.badge}
                  </span>
                  <span className="grid min-w-0 gap-0.5 text-left">
                    <span className="text-xs font-semibold text-foreground">{item.label}</span>
                    <span className="truncate text-[10px] text-muted-foreground">{item.detail}</span>
                  </span>
                  <Plus aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </Button>
              );
            })}
          </div>

          <div className="mt-4 rounded-xl border border-primary/15 bg-gradient-to-br from-primary/[0.06] to-primary/[0.02] p-3">
            <span className="mb-2.5 grid size-7 place-items-center rounded-lg bg-primary/10 text-primary">
              <Sparkles aria-hidden="true" className="size-4" />
            </span>
            <strong className="text-xs font-semibold">Make your first agent</strong>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">Connect a Start node to an Agent, then test your prompt in the chat panel.</p>
            <Button className="mt-2 h-auto px-0 text-xs" onClick={() => setRightTab("chat")} type="button" variant="link">
              Open test chat <ArrowRight aria-hidden="true" />
            </Button>
          </div>
          <div className="mt-auto flex items-center gap-2 pt-5 text-[10px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            All systems operational
            <Button aria-label="Help" className="ml-auto" size="icon-xs" title="Help" type="button" variant="outline">
              <CircleHelp aria-hidden="true" />
            </Button>
          </div>
        </aside>

        <section aria-label="Agentflow canvas" className="flex min-h-0 min-w-0 flex-col bg-canvas">
          <div className="flex h-11 shrink-0 items-center gap-3 border-b bg-card px-3.5 max-[1260px]:gap-2 max-[720px]:h-[38px] max-[720px]:px-2">
            <div className="flex items-center gap-2 whitespace-nowrap text-xs font-semibold text-foreground">
              <span className="grid size-6 place-items-center rounded-md border border-primary/15 bg-primary/5 text-primary"><GitBranch aria-hidden="true" className="size-3.5" /></span>
              <span>Agentflow V2</span>
              <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
            </div>
            <div className="h-4 w-px bg-border" />
            <Button
              aria-expanded={checklistOpen}
              className={cn("h-7 gap-1.5 px-2 text-xs text-muted-foreground", checklistOpen && "bg-muted text-foreground")}
              onClick={() => setChecklistOpen((open) => !open)}
              type="button"
              variant="ghost"
            >
              {blockingIssues.length ? <AlertTriangle aria-hidden="true" className="text-destructive" /> : <Check aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />}
              Validate
              {issues.length > 0 && (
                <Badge className="h-4 px-1.5 text-[10px]" variant={blockingIssues.length ? "destructive" : "secondary"}>{issues.length}</Badge>
              )}
            </Button>
            <div className="h-4 w-px bg-border" />
            <Button aria-label="Undo" className="text-muted-foreground" disabled={!history.canUndo} onClick={() => history.undo()} size="icon-sm" title="Undo (Ctrl+Z)" type="button" variant="ghost">
              <Undo2 aria-hidden="true" />
            </Button>
            <Button aria-label="Redo" className="text-muted-foreground" disabled={!history.canRedo} onClick={() => history.redo()} size="icon-sm" title="Redo (Ctrl+Shift+Z)" type="button" variant="ghost">
              <Redo2 aria-hidden="true" />
            </Button>
            <div className="flex-1" />
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{Math.round(viewport.zoom * 100)}%</span>
            <span className="text-[10px] text-muted-foreground max-[1260px]:hidden">Drag from a node handle to connect</span>
          </div>
          <div className="flow-canvas flex-1">
            {checklistOpen && (
              <div className="absolute top-3 left-3 z-10 w-[min(340px,calc(100%-24px))] rounded-xl border bg-card shadow-lg" role="region" aria-label="Validation checklist">
                <div className="flex items-center justify-between border-b px-3 py-2">
                  <div className="text-xs font-semibold">
                    {issues.length === 0 ? "Ready to run" : `${issues.length} item${issues.length === 1 ? "" : "s"} to review`}
                  </div>
                  <Button aria-label="Close checklist" onClick={() => setChecklistOpen(false)} size="icon-xs" type="button" variant="ghost">
                    <X aria-hidden="true" />
                  </Button>
                </div>
                {issues.length === 0 ? (
                  <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
                    <Check aria-hidden="true" className="size-4 text-emerald-600 dark:text-emerald-400" />
                    No problems found. Open the test chat to try the flow.
                  </div>
                ) : (
                  <ul className="max-h-64 overflow-y-auto p-1.5">
                    {issues.map((issue, index) => (
                      <li key={`${issue.nodeId ?? "flow"}-${index}`}>
                        <button
                          className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
                          disabled={!issue.nodeId}
                          onClick={() => focusNode(issue.nodeId)}
                          type="button"
                        >
                          <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", issue.severity === "error" ? "bg-destructive" : "bg-amber-500")} />
                          <span className="min-w-0 flex-1 leading-relaxed">{issue.message}</span>
                          {issue.nodeId && <ChevronRight aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <ReactFlow
              nodes={displayNodes}
              onInit={(instance) => { flowInstanceRef.current = instance; }}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onConnect={handleConnect}
              onNodeClick={(_event, node) => { setSelectedNodeId(node.id); setRightTab("settings"); }}
              onPaneClick={() => setSelectedNodeId(null)}
              onNodeDragStop={(_event, dragged) => {
                markEdited();
                const kind = dragged.data.nodeType;
                if (dragged.parentId || kind === "start" || kind === "iteration" || kind === "stickyNote" || kind === "humanInput") return;
                const instance = flowInstanceRef.current;
                const target = instance?.getIntersectingNodes(dragged).find((node) => node.data.nodeType === "iteration");
                if (!instance || !target) return;
                // Dropping a step on an Iteration moves it inside; edges to outside nodes are removed.
                const parentPosition = instance.getInternalNode(target.id)?.internals.positionAbsolute ?? target.position;
                setNodes((current) => parentsFirst(current.map((node) => node.id === dragged.id
                  ? { ...node, parentId: target.id, extent: "parent", position: { x: Math.max(12, dragged.position.x - parentPosition.x), y: Math.max(60, dragged.position.y - parentPosition.y) } }
                  : node)));
                setEdges((current) => current.filter((edge) => {
                  if (edge.source !== dragged.id && edge.target !== dragged.id) return true;
                  const other = nodes.find((node) => node.id === (edge.source === dragged.id ? edge.target : edge.source));
                  return other?.parentId === target.id;
                }));
              }}
              onMoveEnd={(_event, nextViewport) => { setViewport(nextViewport); markEdited(); }}
              defaultViewport={viewport}
              fitView
              fitViewOptions={{ padding: 0.3, maxZoom: 1.1 }}
              minZoom={0.25}
              maxZoom={1.6}
              proOptions={{ hideAttribution: true }}
              className="flow-canvas__inner size-full bg-canvas"
            >
              <Background color="var(--flow-dot)" gap={19} size={1.2} />
              <Controls position="bottom-left" showInteractive={false} />
              <MiniMap position="bottom-right" pannable zoomable nodeColor={(node) => {
                const kind = (node.data as FlowNodeData).nodeType;
                return kind === "start" ? "var(--flow-start)" : kind === "condition" ? "var(--flow-condition)" : "var(--flow-agent)";
              }} />
            </ReactFlow>
            <div className="pointer-events-none absolute right-3 bottom-3 flex items-center gap-1.5 text-[9px] text-muted-foreground max-[720px]:hidden">
              <kbd className="rounded border bg-card px-1 py-0.5 font-mono">⌘</kbd> + scroll to zoom
              <span className="mx-1 size-0.5 rounded-full bg-border" />
              <kbd className="rounded border bg-card px-1 py-0.5 font-mono">Space</kbd> + drag to pan
            </div>
          </div>
        </section>

        <aside className="flex min-h-0 flex-col border-l bg-card max-[1000px]:absolute max-[1000px]:top-[104px] max-[1000px]:right-0 max-[1000px]:bottom-[27px] max-[1000px]:z-20 max-[1000px]:w-80 max-[1000px]:shadow-xl max-[720px]:top-[99px] max-[720px]:w-[min(320px,calc(100vw-45px))]">
          <Tabs
            className="flex min-h-0 flex-1 flex-col gap-0"
            onValueChange={(value) => {
              if (value === "chat" || value === "settings") setRightTab(value);
            }}
            value={rightTab}
          >
            <TabsList aria-label="Inspector" className="h-12 w-full justify-start gap-5 rounded-none border-b bg-card px-4 py-0" variant="line">
              <TabsTrigger className="h-full flex-none gap-2 rounded-none px-1 text-xs after:bottom-[-1px]" value="chat">
                <MessageSquareText aria-hidden="true" />
                Test chat
                <span className="size-1.5 rounded-full bg-emerald-500" />
              </TabsTrigger>
              <TabsTrigger className="h-full flex-none gap-2 rounded-none px-1 text-xs after:bottom-[-1px]" value="settings">
                <Settings aria-hidden="true" />
                Settings
              </TabsTrigger>
            </TabsList>

            <TabsContent className="flex min-h-0 flex-1 flex-col overflow-hidden" value="chat">
              <div className="flex items-start justify-between px-4 pb-3 pt-4">
                <div>
                  <p className="text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">PLAYGROUND</p>
                  <h2 className="mt-1 text-base font-semibold tracking-tight">Test your agent</h2>
                </div>
                <Button aria-label="Clear chat" className="text-muted-foreground" onClick={resetChat} size="icon-sm" title="Clear chat and start a new session" type="button" variant="ghost">
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
              <div className="flex items-center justify-between border-b px-4 pb-3 text-[10px] text-muted-foreground">
                <Badge className="gap-1.5 border-primary/15 bg-primary/[0.04] text-primary" variant="outline">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  Agentflow
                </Badge>
                <span className="flex items-center gap-3">
                  {flowId && <Link className="text-primary hover:underline" href={`/workspace/flows/${encodeURIComponent(flowId)}/messages`} title="Every conversation with this flow, with feedback">All conversations</Link>}
                  {chatId && <span className="font-mono" title={`Chat session ${chatId}. Clear the chat to start a new one.`}>session {chatId.slice(0, 8)}</span>}
                </span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
                {messages.length === 0 ? (
                  <div className="m-auto w-full max-w-sm text-center">
                    <div className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
                      <Sparkles aria-hidden="true" className="size-5" />
                    </div>
                    <h3 className="text-sm font-semibold">Try your agent</h3>
                    <p className="mx-auto mt-2 mb-5 max-w-[280px] text-xs leading-relaxed text-muted-foreground">
                      Send a message to see how your flow responds. Your conversation stays private.
                    </p>
                    {!startForm && <><p className="mb-2 text-left text-[10px] font-semibold tracking-[0.12em] text-muted-foreground">TRY ASKING</p>
                    <div className="grid gap-2">
                      {(flowConfig.starterPrompts.length ? flowConfig.starterPrompts : ["How can I get started?", "I need help with an order"]).map((prompt) => (
                        <Button className="h-auto justify-between whitespace-normal px-3 py-2.5 text-left text-xs" key={prompt} onClick={() => setDraft(prompt)} type="button" variant="outline">
                          {prompt} <ArrowRight aria-hidden="true" />
                        </Button>
                      ))}
                    </div></>}
                  </div>
                ) : (
                  messages.map((message) => (
                    <div className={cn("flex gap-2", message.role === "user" && "justify-end")} key={message.id}>
                      {message.role === "assistant" && (
                        <span className="grid size-6 shrink-0 place-items-center rounded-lg border border-primary/15 bg-primary/5 text-primary">
                          <Sparkles aria-hidden="true" className="size-3.5" />
                        </span>
                      )}
                      <div className={cn("grid min-w-0 max-w-[86%] gap-1", message.role === "user" && "justify-items-end")}>
                        <div className="text-[10px] text-muted-foreground">{message.role === "assistant" ? "Agent" : "You"}</div>
                        {message.role === "assistant" && message.steps && message.steps.length > 0 && (
                          <RunSteps executionId={message.executionId} steps={message.steps} />
                        )}
                        {message.attachments && message.attachments.length > 0 && (
                          <ul aria-label="Attached" className="flex flex-wrap justify-end gap-1.5">
                            {message.attachments.map((item, index) => (
                              <li className="flex items-center gap-1.5 rounded-lg border bg-card px-1.5 py-1 text-[11px]" key={`${item.name}-${index}`}>
                                {item.preview
                                  // eslint-disable-next-line @next/next/no-img-element -- a local data URL preview
                                  ? <img alt={item.name} className="max-h-24 max-w-32 rounded object-cover" src={item.preview} />
                                  : <><FileText aria-hidden="true" className="size-4 text-muted-foreground" /><span className="max-w-36 truncate">{item.name}</span></>}
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className={cn(
                          "min-w-0 wrap-break-word rounded-xl border px-3 py-2 text-xs leading-relaxed",
                          (message.role === "user" || message.outcome) && "whitespace-pre-wrap",
                          message.role === "user"
                            ? "rounded-tr-sm border-primary bg-primary text-primary-foreground"
                            : message.outcome === "error"
                              ? "rounded-tl-sm border-destructive/30 bg-destructive/5 text-destructive"
                              : message.outcome === "stopped"
                                ? "rounded-tl-sm bg-muted/50 text-muted-foreground italic"
                                : "rounded-tl-sm bg-muted/50 text-foreground"
                        )}>
                          {message.role === "assistant" && !message.outcome && message.text
                            ? <Markdown text={message.text} />
                            : message.text || (chatBusy && message.role === "assistant" ? <LoaderCircle aria-label="Agent is responding" className="size-4 animate-spin text-primary" /> : "")}
                        </div>
                        {message.role === "assistant" && message.followUps && message.followUps.length > 0 && message.id === messages.at(-1)?.id && !chatBusy && (
                          <div aria-label="Suggested follow-up questions" className="flex flex-wrap gap-1.5" role="group">
                            {message.followUps.map((prompt) => (
                              <Button className="h-auto max-w-full justify-start whitespace-normal px-2.5 py-1.5 text-left text-[11px]" key={prompt} onClick={() => void askQuestion(prompt, false)} size="sm" type="button" variant="outline">
                                {prompt}
                              </Button>
                            ))}
                          </div>
                        )}
                        {message.role === "assistant" && message.action && (
                          <ActionPrompt action={message.action} answered={message.answered} disabled={chatBusy} onAnswer={(type, feedback) => void answerAction(message, type, feedback)} />
                        )}
                        {message.role === "assistant" && flowConfig.chatFeedback && message.chatMessageId && !message.outcome && !message.action && (
                          <div className="flex gap-1">
                            <Button aria-label="Helpful" aria-pressed={message.feedback === "THUMBS_UP"} className={cn(message.feedback === "THUMBS_UP" && "text-emerald-600")} onClick={() => void sendFeedback(message, "THUMBS_UP")} size="icon-xs" type="button" variant="ghost"><ThumbsUp aria-hidden="true" /></Button>
                            <Button aria-label="Not helpful" aria-pressed={message.feedback === "THUMBS_DOWN"} className={cn(message.feedback === "THUMBS_DOWN" && "text-destructive")} onClick={() => void sendFeedback(message, "THUMBS_DOWN")} size="icon-xs" type="button" variant="ghost"><ThumbsDown aria-hidden="true" /></Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>
              {startForm ? (
                <StartFormView
                  disabled={chatBusy || messages.some((message) => message.action && !message.answered)}
                  form={startForm}
                  onSubmit={(values) => void submitForm(values, formQuestion(startForm, values))}
                />
              ) : (
              <form
                className="mx-3 mb-2 rounded-xl border bg-card p-3 shadow-sm focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/15"
                onDragOver={(event) => { if (canUpload(capabilities) && event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
                onDrop={(event) => {
                  if (!canUpload(capabilities) || !event.dataTransfer.files.length) return;
                  event.preventDefault();
                  void attachFiles(Array.from(event.dataTransfer.files));
                }}
                onSubmit={sendChat}
              >
                {pendingUploads.length > 0 && (
                  <ul aria-label="Attachments" className="mb-2 flex flex-wrap gap-1.5">
                    {pendingUploads.map((item) => (
                      <li className="flex max-w-full items-center gap-1.5 rounded-lg border bg-muted/40 py-1 pr-1 pl-1.5 text-[11px]" key={item.id}>
                        {item.preview
                          // eslint-disable-next-line @next/next/no-img-element -- a local data URL preview
                          ? <img alt="" className="size-6 rounded object-cover" src={item.preview} />
                          : <FileText aria-hidden="true" className="size-4 text-muted-foreground" />}
                        <span className="max-w-36 truncate" title={item.upload.name}>{item.upload.name}</span>
                        <span className="text-muted-foreground">{formatBytes(item.size)}</span>
                        <Button aria-label={`Remove ${item.upload.name}`} onClick={() => setPendingUploads((current) => current.filter((other) => other.id !== item.id))} size="icon-xs" type="button" variant="ghost">
                          <X aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {uploadError && <p className="mb-2 text-[11px] text-destructive" role="alert">{uploadError}</p>}
                <Textarea
                  aria-label="Message your agent"
                  className="min-h-12 resize-none border-0 bg-transparent px-0 py-1 text-sm shadow-none focus-visible:border-transparent focus-visible:ring-0"
                  maxLength={20_000}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleChatKeyDown}
                  placeholder="Message your agent…"
                  rows={2}
                  value={draft}
                />
                <div className="mt-2 flex items-center justify-between gap-2">
                  {canUpload(capabilities) && (
                    <>
                      <input
                        accept={acceptAttribute(capabilities)}
                        aria-hidden="true"
                        className="hidden"
                        multiple
                        onChange={(event) => {
                          const files = Array.from(event.target.files ?? []);
                          event.target.value = "";
                          void attachFiles(files);
                        }}
                        ref={fileInputRef}
                        tabIndex={-1}
                        type="file"
                      />
                      <Button
                        aria-label={capabilities.images.enabled && capabilities.files.enabled ? "Attach images or files" : capabilities.images.enabled ? "Attach images" : "Attach files"}
                        className="text-muted-foreground"
                        disabled={chatBusy}
                        onClick={() => fileInputRef.current?.click()}
                        size="icon-sm"
                        title={capabilities.images.enabled && capabilities.files.enabled ? "Attach images or files" : capabilities.images.enabled ? "Attach images" : "Attach files"}
                        type="button"
                        variant="ghost"
                      >
                        <Paperclip aria-hidden="true" />
                      </Button>
                    </>
                  )}
                  <span className="mr-auto text-[10px] text-muted-foreground">
                    <kbd className="rounded border bg-muted px-1 py-0.5 font-mono">Enter</kbd> to send · <kbd className="rounded border bg-muted px-1 py-0.5 font-mono">Shift + Enter</kbd> {canUpload(capabilities) ? "new line" : "for a new line"}
                  </span>
                  {chatBusy ? (
                    <Button aria-label="Stop generating" onClick={stopChat} size="icon" title="Stop generating" type="button" variant="outline">
                      <CircleStop aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button aria-label="Send message" disabled={!draft.trim()} size="icon" type="submit">
                      <Send aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </form>
              )}
              <div className="flex items-center justify-center gap-1.5 px-2 pb-3 text-center text-[10px] text-muted-foreground">
                <ShieldCheck aria-hidden="true" className="size-3.5 text-primary" />
                {serverModelKeys ? "Nodes without a key use the server's model key" : "Responses use your own model API keys"}
              </div>
            </TabsContent>

            <TabsContent className="min-h-0 flex-1 overflow-y-auto pb-4" value="settings">
              {activeNode ? (
                <>
                  <div className="flex items-start justify-between px-4 pb-4 pt-4">
                    <div>
                      <p className="text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">NODE SETTINGS</p>
                      <h2 className="mt-1 text-base font-semibold tracking-tight">{activeNode.data.label}</h2>
                    </div>
                    <Button
                      aria-label="Delete node"
                      onClick={() => {
                        const removed = new Set([activeNode.id, ...nodes.filter((node) => node.parentId === activeNode.id).map((node) => node.id)]);
                        setNodes((current) => current.filter((node) => !removed.has(node.id)));
                        setEdges((current) => current.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)));
                        setSelectedNodeId(null);
                        markEdited();
                      }}
                      size="icon-sm"
                      title="Delete node"
                      type="button"
                      variant="destructive"
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                  <div className="mx-4 mb-4 flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                    <Badge className={cn("size-9 shrink-0 rounded-xl p-0 text-xs", paletteBadgeClasses[activeNode.data.nodeType])} variant="secondary">
                      {paletteItems.find((item) => item.type === activeNode.data.nodeType)?.badge}
                    </Badge>
                    <div className="grid min-w-0 gap-1">
                      <strong className="text-xs font-semibold">
                        {nodeMetadata[activeNode.data.nodeType].title}
                      </strong>
                      <span className="truncate text-[10px] text-muted-foreground">Agentflow node · {activeNode.id}</span>
                    </div>
                  </div>

                  <div className="grid gap-2 px-4 pb-4">
                    <Label htmlFor="node-name">Node name</Label>
                    <Input id="node-name" maxLength={80} onChange={(event) => updateNodeLabel(event.target.value)} value={activeNode.data.label} />
                  </div>

                  <NodeSettings
                    serverModelKeys={serverModelKeys}
                    credentials={credentials}
                    documentStores={documentStores}
                    tools={tools}
                    flows={flows.filter((flow) => flow.id !== flowId)}
                    key={activeNode.id}
                    node={activeNode}
                    onConfigChange={updateNodeConfig}
                    onRemapSourceHandles={remapSourceHandles}
                    insideIteration={Boolean(activeNode.parentId)}
                    stateKeys={stateKeys}
                    upstream={upstreamNodes}
                    workspaceVariables={workspaceVariables.map((variable) => variable.name)}
                  />
                  <div className="mx-4 mt-2 flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                    <span>Changes save with your flow</span>
                    <Button
                      className="h-auto px-1 text-destructive"
                      onClick={() => {
                        const removed = new Set([activeNode.id, ...nodes.filter((node) => node.parentId === activeNode.id).map((node) => node.id)]);
                        setNodes((current) => current.filter((node) => !removed.has(node.id)));
                        setEdges((current) => current.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)));
                        setSelectedNodeId(null);
                        markEdited();
                      }}
                      type="button"
                      variant="link"
                    >
                      Delete node
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                  <span className="mb-4 grid size-11 place-items-center rounded-2xl border border-primary/15 bg-primary/5 text-primary">
                    <Settings aria-hidden="true" className="size-5" />
                  </span>
                  <p className="text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">FLOW SETTINGS</p>
                  <h2 className="mt-1 text-sm font-semibold">Choose a node</h2>
                  <p className="mt-2 mb-4 max-w-[240px] text-xs leading-relaxed text-muted-foreground">Select a node on the canvas to edit its settings and behavior.</p>
                  <Button onClick={() => setRightTab("chat")} type="button" variant="outline">Open test chat</Button>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </aside>
      </div>

      <footer className="flex h-[27px] shrink-0 items-center justify-between border-t bg-card px-3.5 text-[10px] text-muted-foreground max-[720px]:px-2 max-[720px]:text-[9px]">
        <div className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-emerald-500" />
          Draft flow <span className="text-border">·</span> {nodes.length} nodes <span className="text-border">·</span> {edges.length} connections
        </div>
        <div className="flex items-center gap-2 max-[720px]:gap-1">
          <kbd className="rounded border bg-muted px-1 py-0.5 font-mono text-[9px]">⌘ S</kbd>
          <span>Save flow</span><span className="text-border">·</span><span>Help center</span>
          <CircleHelp aria-label="Help" className="size-3.5" />
        </div>
      </footer>

      {flowId && (
        <FlowConfigDialog
          flowId={flowId}
          flowName={flowName}
          nodes={nodes.map((node) => ({ id: node.id, label: node.data.label, nodeType: node.data.nodeType }))}
          onOpenChange={setConfigOpen}
          onSaved={setFlowConfig}
          open={configOpen}
          stateKeys={stateKeys}
          variables={workspaceVariables.map((variable) => variable.name)}
        />
      )}
      <SaveTemplateDialog flow={templateFlow} onOpenChange={(open) => { if (!open) setTemplateFlow(null); }} onSaved={(template) => setSavedTemplateName(template.name)} open={Boolean(templateFlow)} />
      <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} onAuthenticated={(email) => {
        setUser({ email });
        setAuthOpen(false);
        setWorkspaceError("");
        void loadWorkspace();
      }} />
    </main>
  );
}

function RunSteps({ steps, executionId }: { steps: RunStep[]; executionId?: string }) {
  const [open, setOpen] = useState(false);
  const running = steps.some((step) => step.status === "INPROGRESS");
  const failed = steps.find((step) => step.status === "ERROR" || step.status === "TIMEOUT");
  const totalMs = steps.reduce((sum, step) => sum + (step.elapsedMs ?? 0), 0);

  return (
    <div className="rounded-lg border bg-card text-[11px]">
      <button
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <ChevronRight aria-hidden="true" className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
        <span className="font-medium">
          {running ? "Running" : failed ? "Stopped at" : "Ran"} {steps.length} step{steps.length === 1 ? "" : "s"}
          {failed ? ` · ${failed.label}` : ""}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {steps.map((step) => (
            <span className={cn("size-1.5 rounded-full", statusDotClasses[step.status])} key={step.nodeId} title={`${step.label}: ${step.status}`} />
          ))}
        </span>
      </button>
      {open && (
        <ol className="grid gap-1 border-t px-2.5 py-2">
          {steps.map((step) => (
            <li className="grid gap-0.5" key={step.nodeId}>
              <div className="flex items-center gap-2">
                <span className={cn("size-1.5 shrink-0 rounded-full", statusDotClasses[step.status])} />
                <span className="min-w-0 truncate font-medium text-foreground">{step.label}</span>
                {step.branch && <Badge className="h-4 px-1 text-[9px]" variant="secondary">{step.branch}</Badge>}
                <span className="ml-auto shrink-0 font-mono text-muted-foreground tabular-nums">
                  {step.status === "INPROGRESS" ? "…" : `${step.elapsedMs ?? 0} ms`}
                </span>
              </div>
              {step.error && <p className="pl-3.5 text-destructive">{step.error}</p>}
              {!step.error && step.output && step.nodeType !== "start" && (
                <p className="line-clamp-2 pl-3.5 text-muted-foreground">{step.output}</p>
              )}
              {!!step.usedTools?.length && <p className="pl-3.5 text-muted-foreground">Tools: {step.usedTools.join(", ")}</p>}
              {!!step.sources?.length && <p className="pl-3.5 text-muted-foreground">Sources: {[...new Set(step.sources.map((source) => source.name))].join(", ")}</p>}
            </li>
          ))}
          <li className="mt-1 flex justify-between border-t pt-1.5 font-mono text-[10px] text-muted-foreground">
            {executionId
              ? <a className="text-primary hover:underline" href={`/workspace/executions?id=${encodeURIComponent(executionId)}`} rel="noopener" target="_blank" title="Open this run in Executions">execution {executionId.slice(0, 8)} ↗</a>
              : <span>execution pending</span>}
            <span>{totalMs} ms</span>
          </li>
        </ol>
      )}
    </div>
  );
}

function ActionPrompt({ action, answered, disabled, onAnswer }: { action: PendingAction; answered?: string; disabled: boolean; onAnswer: (type: "proceed" | "reject", feedback: string) => void }) {
  const [feedback, setFeedback] = useState("");
  if (answered) return <p className="text-[10px] text-muted-foreground">You chose {answered}.</p>;
  return (
    <div className="grid gap-2 rounded-lg border border-pink-500/25 bg-pink-500/[0.04] p-2.5 text-xs">
      {!!action.toolCalls?.length && (
        <ul className="grid gap-1 font-mono text-[10px] text-muted-foreground">
          {action.toolCalls.map((call, index) => <li className="truncate" key={`${call.name}-${index}`} title={JSON.stringify(call.args)}>{call.name}({JSON.stringify(call.args)})</li>)}
        </ul>
      )}
      {action.feedback && (
        <Textarea aria-label="Feedback for the flow" className="min-h-12 resize-none bg-card text-xs" maxLength={4000} onChange={(event) => setFeedback(event.target.value)} placeholder="Optional feedback" rows={2} value={feedback} />
      )}
      <div className="flex gap-2">
        {action.buttons.map((button) => (
          <Button disabled={disabled} key={button.type} onClick={() => onAnswer(button.type, feedback)} size="sm" type="button" variant={button.type === "proceed" ? "default" : "outline"}>
            {button.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
