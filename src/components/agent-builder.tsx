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
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AuthDialog } from "@/components/auth-dialog";
import { FlowNode, type CanvasNode, type FlowNodeData, type NodeKind } from "@/components/flow-nodes";
import type { FlowDefinition } from "@/lib/agentflow/types";

type FlowSummary = { id: string; name: string; updatedAt?: string };
type ChatMessage = { id: string; role: "user" | "assistant"; text: string };
type AuthenticatedUser = { email: string };

const nodeTypes = { agentFlowNode: FlowNode };

function makeNode(id: string, nodeType: NodeKind, x: number, y: number): CanvasNode {
  const labels: Record<NodeKind, string> = {
    start: "Start",
    agent: "Agent",
    llm: "LLM",
    condition: "Condition",
    directReply: "Direct Reply",
    customFunction: "Custom Function",
  };
  const config: Record<string, unknown> = {};
  if (nodeType === "agent" || nodeType === "llm") {
    config.model = "gpt-6-luna";
    config.systemPrompt = "You are a helpful assistant. Be clear, accurate, and concise.";
    config.reasoningEffort = "low";
    config.maxTokens = 1200;
  }
  if (nodeType === "directReply") config.message = "Thanks for reaching out. How can I help?";
  if (nodeType === "condition") {
    config.operator = "contains";
    config.value = "urgent";
  }
  return {
    id,
    type: "agentFlowNode",
    position: { x, y },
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
    nodes: nodes.map(({ id, type, position, data }) => ({
      id,
      type,
      position,
      data: { nodeType: data.nodeType, label: data.label, config: data.config },
    })),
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
    onNode: (event: { nodeId: string; status: "INPROGRESS" | "FINISHED" | "ERROR" }) => void;
    onError: (message: string) => void;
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
      if (event === "error" && typeof data.message === "string") callbacks.onError(data.message);
    } catch {
      callbacks.onError("The prediction server returned an unreadable event.");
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
  { type: "customFunction", label: "Custom Function", detail: "Requires a code sandbox", badge: "ƒ" },
];

export function AgentBuilder() {
  const [nodes, setNodes] = useState<CanvasNode[]>(starterNodes);
  const [edges, setEdges] = useState<Edge[]>(starterEdges);
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>("agent-1");
  const [flowId, setFlowId] = useState<string | null>(null);
  const [flowName, setFlowName] = useState("Customer support agent");
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [rightTab, setRightTab] = useState<"chat" | "settings">("chat");
  const [saveState, setSaveState] = useState<"preview" | "editing" | "saving" | "saved">("preview");
  const [workspaceError, setWorkspaceError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const activeNode = useMemo(() => nodes.find((node) => node.id === selectedNodeId) ?? null, [nodes, selectedNodeId]);

  const loadFlow = useCallback(async (id: string) => {
    const response = await fetch(`/api/flows/${encodeURIComponent(id)}`, { cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Could not open this flow.");
    const flow = result.flow;
    setFlowId(flow.id);
    setFlowName(flow.name);
    setNodes(flow.flowData.nodes as CanvasNode[]);
    setEdges(flow.flowData.edges as Edge[]);
    if (flow.flowData.viewport) setViewport(flow.flowData.viewport);
    setSelectedNodeId(flow.flowData.nodes.find((node: CanvasNode) => node.data.nodeType === "agent")?.id ?? null);
    setMessages([]);
    setSaveState("saved");
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      const sessionResponse = await fetch("/api/auth/me", { cache: "no-store" });
      if (!sessionResponse.ok) return;
      const session = await sessionResponse.json();
      setUser(session.user);
      const response = await fetch("/api/flows", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load your flows.");
      const options = result.flows as FlowSummary[];
      setFlows(options);
      if (options[0]) await loadFlow(options[0].id);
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
    setEdges((current) =>
      addEdge(
        {
          ...connection,
          id: `edge-${crypto.randomUUID()}`,
          type: "smoothstep",
          animated: true,
          style: { stroke: "#7665e8", strokeWidth: 2 },
        },
        current,
      ),
    );
    markEdited();
  }, [markEdited]);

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
    const slot = nodes.length;
    const next = makeNode(id, kind, 270 + (slot % 2) * 250, 130 + Math.floor(slot / 2) * 170);
    setNodes((current) => [...current, next]);
    setSelectedNodeId(id);
    setRightTab("settings");
    markEdited();
  };

  const createNewFlow = () => {
    setFlowId(null);
    setFlowName("Untitled agent");
    setNodes(starterNodes());
    setEdges(starterEdges());
    setSelectedNodeId("agent-1");
    setMessages([]);
    setSaveState("preview");
    setWorkspaceError("");
  };

  const saveFlow = async (): Promise<string | null> => {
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

  const sendChat = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const question = draft.trim();
    if (!question || chatBusy) return;
    if (!user) {
      setAuthOpen(true);
      return;
    }

    setChatBusy(true);
    const savedFlowId = await saveFlow();
    if (!savedFlowId) {
      setChatBusy(false);
      return;
    }

    const priorHistory = messages.map(({ role, text }) => ({ role, content: text }));
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", text: question };
    const assistantId = crypto.randomUUID();
    setMessages((current) => [...current, userMessage, { id: assistantId, role: "assistant", text: "" }]);
    setDraft("");
    setWorkspaceError("");

    try {
      const response = await fetch(`/api/v1/prediction/${encodeURIComponent(savedFlowId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          streaming: true,
          chatId: crypto.randomUUID(),
          history: priorHistory,
        }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "The agent could not answer.");
      }
      await readEventStream(response, {
        onToken: (token) => setMessages((current) => current.map((message) =>
          message.id === assistantId ? { ...message, text: message.text + token } : message,
        )),
        onNode: (runEvent) => setNodes((current) => current.map((node) =>
          node.id === runEvent.nodeId ? { ...node, data: { ...node.data, status: runEvent.status } } : node,
        )),
        onError: (message) => setMessages((current) => current.map((item) =>
          item.id === assistantId ? { ...item, text: item.text || message } : item,
        )),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The agent could not answer.";
      setMessages((current) => current.map((item) => item.id === assistantId ? { ...item, text: item.text || message } : item));
    } finally {
      setChatBusy(false);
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
    createNewFlow();
  };

  const validateCanvas = () => {
    const starts = nodes.filter((node) => node.data.nodeType === "start");
    if (starts.length !== 1) {
      setWorkspaceError("An Agentflow needs exactly one Start node.");
      return;
    }
    const ids = new Set(nodes.map((node) => node.id));
    if (edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) {
      setWorkspaceError("A connection points to a node that is no longer on the canvas.");
      return;
    }
    setWorkspaceError("Flow structure looks good. Connect an Agent node to generate a response.");
  };

  const saveLabel = saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Save flow";
  const config = activeNode?.data.config ?? {};

  return (
    <main className="studio-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark"><span /></div>
          <div className="brand-name">agent<span>studio</span></div>
          <div className="topbar-divider" />
          <div className="workspace-switcher">
            <span className="workspace-switcher__avatar">{user?.email?.slice(0, 1).toUpperCase() ?? "W"}</span>
            <span>{user ? "My workspace" : "Preview workspace"}</span>
            <span className="chevron">⌄</span>
          </div>
        </div>
        <div className="topbar-center">
          <span className="breadcrumb-muted">Agentflows</span><span className="breadcrumb-slash">/</span>
          <input className="flow-title-input" value={flowName} onChange={(event) => { setFlowName(event.target.value); markEdited(); }} aria-label="Flow name" />
          <span className={`save-state save-state--${saveState}`}><i />{saveState === "saved" ? "All changes saved" : saveState === "saving" ? "Saving changes" : saveState === "editing" ? "Unsaved changes" : "Preview mode"}</span>
        </div>
        <div className="topbar-actions">
          {user ? (
            <button className="user-chip" onClick={signOut} title="Sign out"><span className="user-chip__dot" />{user.email}<span className="chevron">⌄</span></button>
          ) : (
            <button className="button button--subtle" onClick={() => setAuthOpen(true)}>Sign in</button>
          )}
          <button className="button button--secondary" onClick={() => void saveFlow()} disabled={saveState === "saving"}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 3.5h10l2.5 2.6v10.4H4zM7 3.5v5h6v-5M7 16.5v-5h7v5" /></svg>
            {saveLabel}
          </button>
          <button className="button button--primary" onClick={() => setRightTab("chat")}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 7 6-7 6z" /></svg>
            Test flow
          </button>
          <button className="icon-button topbar-more" aria-label="More actions"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4" cy="10" r="1" /><circle cx="10" cy="10" r="1" /><circle cx="16" cy="10" r="1" /></svg></button>
        </div>
      </header>

      {!user && (
        <div className="preview-banner">
          <span className="preview-banner__icon">✦</span>
          <span><strong>Preview workspace</strong> — edit the canvas now. Sign in and configure MongoDB and OpenAI to save and run it.</span>
          <button onClick={() => setAuthOpen(true)}>Set up workspace <span aria-hidden="true">→</span></button>
        </div>
      )}

      {workspaceError && <div className="workspace-error" role="status"><span>!</span>{workspaceError}<button onClick={() => setWorkspaceError("")} aria-label="Dismiss message">×</button></div>}

      <div className="workspace-layout">
        <nav className="icon-rail" aria-label="Main navigation">
          <button className="rail-button is-active" aria-label="Flows" title="Flows"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/></svg></button>
          <button className="rail-button" aria-label="Credentials" title="Credentials"><svg viewBox="0 0 24 24"><circle cx="8.5" cy="14.5" r="4.5"/><path d="m12 11 7-7 2 2-2 2 2 2-3 3-2-2-2 2"/></svg></button>
          <button className="rail-button" aria-label="Document stores" title="Document stores"><svg viewBox="0 0 24 24"><path d="M5 4.5h9l5 5v10H5zM14 4.5v5h5M8 14h8M8 17h6"/></svg></button>
          <button className="rail-button" aria-label="Tools" title="Tools"><svg viewBox="0 0 24 24"><path d="M14 6a5 5 0 0 0-6.5 6.5L4 16l4 4 3.5-3.5A5 5 0 0 0 18 10l-3 3-4-4z"/></svg></button>
          <div className="rail-spacer" />
          <button className="rail-button" aria-label="Settings" title="Settings"><svg viewBox="0 0 24 24"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z"/><path d="m19 13.5 1.3 1-1.4 2.4-1.6-.5a7.8 7.8 0 0 1-1.4.8l-.3 1.7h-2.8l-.3-1.7a7.8 7.8 0 0 1-1.4-.8l-1.6.5-1.4-2.4 1.3-1a7.4 7.4 0 0 1 0-1.6l-1.3-1 1.4-2.4 1.6.5a7.8 7.8 0 0 1 1.4-.8l.3-1.7h2.8l.3 1.7a7.8 7.8 0 0 1 1.4.8l1.6-.5 1.4 2.4-1.3 1a7.4 7.4 0 0 1 0 1.6Z"/></svg></button>
          <div className="rail-profile">{user?.email?.slice(0, 1).toUpperCase() ?? "A"}</div>
        </nav>

        <aside className="node-library">
          <div className="library-heading">
            <div><p className="eyebrow">BUILD</p><h1>Agentflow</h1></div>
            <button className="icon-button" aria-label="Collapse node library"><svg viewBox="0 0 20 20"><path d="m12 4-6 6 6 6" /></svg></button>
          </div>
          <div className="flow-select-wrap">
            <label className="eyebrow" htmlFor="flow-select">YOUR FLOWS</label>
            <select id="flow-select" value={flowId ?? "__new"} onChange={(event) => {
              if (event.target.value === "__new") createNewFlow();
              else void loadFlow(event.target.value).catch((error) => setWorkspaceError(error.message));
            }}>
              <option value="__new">{flowId ? "＋ New agent flow" : flowName}</option>
              {flows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}
            </select>
            <button className="new-flow-button" onClick={createNewFlow}><span>＋</span> New flow</button>
          </div>

          <div className="library-section-title"><span>AGENTFLOW NODES</span><span className="library-section-count">6</span></div>
          <div className="node-palette">
            {paletteItems.map((item) => {
              const startExists = item.type === "start" && nodes.some((node) => node.data.nodeType === "start");
              return (
                <button className="palette-node" key={item.type} onClick={() => addNode(item.type)} disabled={startExists}>
                  <span className={`palette-node__badge palette-node__badge--${item.type}`}>{item.badge}</span>
                  <span className="palette-node__copy"><strong>{item.label}</strong><small>{item.detail}</small></span>
                  <span className="palette-node__add">＋</span>
                </button>
              );
            })}
          </div>
          <div className="library-callout">
            <div className="callout-sparkle">✦</div>
            <strong>Make your first agent</strong>
            <p>Connect a Start node to an Agent, then test your prompt in the chat panel.</p>
            <button onClick={() => setRightTab("chat")}>Open test chat <span>→</span></button>
          </div>
          <div className="library-footer"><span className="online-indicator" /> All systems operational <button aria-label="Help">?</button></div>
        </aside>

        <section className="canvas-area" aria-label="Agentflow canvas">
          <div className="canvas-toolbar">
            <div className="canvas-mode"><span className="canvas-mode__icon">⌘</span><span>Agentflow V2</span><span className="chevron">⌄</span></div>
            <span className="canvas-toolbar-divider" />
            <button className="canvas-tool" onClick={validateCanvas}><span className="validate-icon">✓</span> Validate</button>
            <div className="canvas-toolbar-spacer" />
            <span className="canvas-zoom-label">{Math.round(viewport.zoom * 100)}%</span>
            <span className="canvas-hint">Drag from a node handle to connect</span>
          </div>
          <div className="flow-canvas">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onConnect={handleConnect}
              onNodeClick={(_event, node) => { setSelectedNodeId(node.id); setRightTab("settings"); }}
              onPaneClick={() => setSelectedNodeId(null)}
              onNodeDragStop={() => markEdited()}
              onMoveEnd={(_event, nextViewport) => { setViewport(nextViewport); markEdited(); }}
              defaultViewport={viewport}
              fitView
              fitViewOptions={{ padding: 0.3, maxZoom: 1.1 }}
              minZoom={0.25}
              maxZoom={1.6}
              proOptions={{ hideAttribution: true }}
              className="flow-canvas__inner"
            >
              <Background color="#dfe3ed" gap={19} size={1.2} />
              <Controls position="bottom-left" showInteractive={false} />
              <MiniMap position="bottom-right" pannable zoomable nodeColor={(node) => {
                const kind = (node.data as FlowNodeData).nodeType;
                return kind === "start" ? "#44b890" : kind === "condition" ? "#e6a844" : "#8c7cf1";
              }} />
            </ReactFlow>
            <div className="canvas-corner-note"><span>⌘</span> + scroll to zoom <i /> <span>Space</span> + drag to pan</div>
          </div>
        </section>

        <aside className="right-panel">
          <div className="right-panel__tabs" role="tablist" aria-label="Inspector">
            <button role="tab" aria-selected={rightTab === "chat"} onClick={() => setRightTab("chat")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 4.5h13v9h-7l-4.5 3v-3h-1.5zM6.5 8h7M6.5 11h4" /></svg>Test chat<span className="tab-live-dot" /></button>
            <button role="tab" aria-selected={rightTab === "settings"} onClick={() => setRightTab("settings")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"/><path d="m16.5 10 1-.8-1-1.8-1.2.4a6 6 0 0 0-1-.6l-.2-1.3h-2.1l-.2 1.3a6 6 0 0 0-1 .6l-1.2-.4-1 1.8 1 .8a5 5 0 0 0 0 1.1l-1 .8 1 1.8 1.2-.4a6 6 0 0 0 1 .6l.2 1.3h2.1l.2-1.3a6 6 0 0 0 1-.6l1.2.4 1-1.8-1-.8a5 5 0 0 0 0-1.1Z"/></svg>Settings</button>
          </div>

          {rightTab === "chat" ? (
            <div className="test-chat-panel">
              <div className="panel-title-row">
                <div><p className="eyebrow">PLAYGROUND</p><h2>Test your agent</h2></div>
                <button className="icon-button" onClick={() => setMessages([])} aria-label="Clear chat"><svg viewBox="0 0 20 20"><path d="M4 6h12M8 6V4h4v2m-7 0 1 11h8l1-11M8.5 9v5M11.5 9v5" /></svg></button>
              </div>
              <div className="chat-meta"><span className="chat-meta__pill"><i /> Agentflow</span><span>Temporary session</span></div>
              <div className="chat-messages">
                {messages.length === 0 ? (
                  <div className="chat-welcome">
                    <div className="chat-welcome__icon"><span className="brand-mark"><span /></span></div>
                    <h3>Try your agent</h3>
                    <p>Send a message to see how your flow responds. Your conversation stays private.</p>
                    <div className="suggestion-label">TRY ASKING</div>
                    <button className="suggestion-chip" onClick={() => setDraft("How can I get started?")}>How can I get started? <span>↗</span></button>
                    <button className="suggestion-chip" onClick={() => setDraft("I need help with an order")}>I need help with an order <span>↗</span></button>
                  </div>
                ) : messages.map((message) => (
                  <div className={`chat-message chat-message--${message.role}`} key={message.id}>
                    {message.role === "assistant" && <span className="chat-message__avatar"><span className="brand-mark"><span /></span></span>}
                    <div className="chat-message__body">
                      <div className="chat-message__label">{message.role === "assistant" ? "Agent" : "You"}</div>
                      <div className="chat-message__text">{message.text || (chatBusy && message.role === "assistant" ? <span className="typing-indicator"><i /><i /><i /></span> : "")}</div>
                    </div>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
              <form className="chat-composer" onSubmit={sendChat}>
                <textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={handleChatKeyDown} placeholder="Message your agent…" rows={2} maxLength={20_000} aria-label="Message your agent" />
                <div className="chat-composer__bottom"><span><kbd>↵</kbd> to send · <kbd>⇧ ↵</kbd> for a new line</span><button className="send-button" type="submit" aria-label="Send message" disabled={!draft.trim() || chatBusy}>{chatBusy ? <span className="send-spinner" /> : <svg viewBox="0 0 20 20"><path d="M3 10h13M10 4l6 6-6 6" /></svg>}</button></div>
              </form>
              <div className="chat-footnote"><span className="secure-icon">◇</span> Responses use your server-side OpenAI configuration</div>
            </div>
          ) : (
            <div className="node-settings-panel">
              {activeNode ? (
                <>
                  <div className="panel-title-row"><div><p className="eyebrow">NODE SETTINGS</p><h2>{activeNode.data.label}</h2></div><button className="icon-button icon-button--danger" onClick={() => {
                    setNodes((current) => current.filter((node) => node.id !== activeNode.id));
                    setEdges((current) => current.filter((edge) => edge.source !== activeNode.id && edge.target !== activeNode.id));
                    setSelectedNodeId(null);
                    markEdited();
                  }} aria-label="Delete node"><svg viewBox="0 0 20 20"><path d="M4 6h12M8 6V4h4v2m-7 0 1 11h8l1-11M8.5 9v5M11.5 9v5" /></svg></button></div>
                  <div className="node-kind-card"><span className={`palette-node__badge palette-node__badge--${activeNode.data.nodeType}`}>{paletteItems.find((item) => item.type === activeNode.data.nodeType)?.badge}</span><div><strong>{activeNode.data.nodeType === "directReply" ? "Direct Reply" : activeNode.data.nodeType === "customFunction" ? "Custom Function" : activeNode.data.nodeType[0].toUpperCase() + activeNode.data.nodeType.slice(1)}</strong><small>Agentflow node · {activeNode.id}</small></div></div>
                  <label className="field-label">Node name<input value={activeNode.data.label} onChange={(event) => updateNodeLabel(event.target.value)} maxLength={80} /></label>

                  {(activeNode.data.nodeType === "agent" || activeNode.data.nodeType === "llm") && (
                    <>
                      <label className="field-label">Model<select value={String(config.model ?? "gpt-6-luna")} onChange={(event) => updateNodeConfig("model", event.target.value)}><option value="gpt-6-luna">GPT-6 Luna</option><option value="gpt-6.1-terra">GPT-6.1 Terra</option><option value="gpt-6.1-sol">GPT-6.1 Sol</option></select></label>
                      <label className="field-label">System instructions<textarea className="settings-textarea" value={String(config.systemPrompt ?? "")} onChange={(event) => updateNodeConfig("systemPrompt", event.target.value)} rows={6} maxLength={12_000} placeholder="Tell the agent what it should do…" /></label>
                      <label className="field-label">Reasoning effort<select value={String(config.reasoningEffort ?? "low")} onChange={(event) => updateNodeConfig("reasoningEffort", event.target.value)}><option value="low">Low · faster</option><option value="medium">Medium · balanced</option><option value="high">High · more thorough</option></select></label>
                      <label className="field-label">Max output tokens<input type="number" min="1" max="4096" value={Number(config.maxTokens ?? 1200)} onChange={(event) => updateNodeConfig("maxTokens", Number(event.target.value))} /></label>
                    </>
                  )}

                  {activeNode.data.nodeType === "directReply" && <label className="field-label">Reply message<textarea className="settings-textarea" value={String(config.message ?? "")} onChange={(event) => updateNodeConfig("message", event.target.value)} rows={5} maxLength={4000} placeholder="Write the response to send…" /><small className="field-hint">Use <code>{"{{input}}"}</code> to include the incoming message.</small></label>}

                  {activeNode.data.nodeType === "condition" && (
                    <>
                      <label className="field-label">Operator<select value={String(config.operator ?? "contains")} onChange={(event) => updateNodeConfig("operator", event.target.value)}><option value="contains">Contains</option><option value="equals">Equals</option><option value="not equals">Does not equal</option><option value="is not empty">Is not empty</option></select></label>
                      <label className="field-label">Value<input value={String(config.value ?? "")} onChange={(event) => updateNodeConfig("value", event.target.value)} /></label>
                      <div className="settings-note">Connect the true and false handles to different next steps.</div>
                    </>
                  )}

                  {activeNode.data.nodeType === "start" && <div className="settings-note settings-note--accent"><strong>Input variable</strong><span>question · the message sent by the user</span></div>}
                  {activeNode.data.nodeType === "customFunction" && <div className="sandbox-notice"><span>!</span><div><strong>Code execution is paused</strong><p>Custom code will stay disabled until an isolated sandbox is configured.</p></div></div>}
                  <div className="settings-panel-footer"><span>Changes save with your flow</span><button className="delete-node-link" onClick={() => {
                    setNodes((current) => current.filter((node) => node.id !== activeNode.id));
                    setEdges((current) => current.filter((edge) => edge.source !== activeNode.id && edge.target !== activeNode.id));
                    setSelectedNodeId(null);
                    markEdited();
                  }}>Delete node</button></div>
                </>
              ) : (
                <div className="settings-empty"><span className="settings-empty__icon">◇</span><p className="eyebrow">FLOW SETTINGS</p><h2>Choose a node</h2><p>Select a node on the canvas to edit its settings and behavior.</p><button className="button button--secondary" onClick={() => setRightTab("chat")}>Open test chat</button></div>
              )}
            </div>
          )}
        </aside>
      </div>

      <footer className="statusbar"><div><span className="online-indicator" /> Draft flow <i /> {nodes.length} nodes <i /> {edges.length} connections</div><div><span className="statusbar__shortcut">⌘ S</span> Save flow <i /> Help center <span className="statusbar__help">?</span></div></footer>

      <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} onAuthenticated={(email) => {
        setUser({ email });
        setAuthOpen(false);
        setWorkspaceError("");
        void loadWorkspace();
      }} />
    </main>
  );
}
