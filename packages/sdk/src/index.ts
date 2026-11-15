// TypeScript client for Agent Creator. Works in Node 18+, Deno, Bun and browsers; it only needs fetch.

export type HumanInput = {
  type: "proceed" | "reject";
  feedback?: string;
  /** The `action.id` being answered. Optional; when sent, a stale answer is refused with 409. */
  actionId?: string;
};

export type PendingAction = {
  id: string;
  type: "humanInput" | "toolApproval";
  nodeId: string;
  label: string;
  message: string;
  feedback: boolean;
  buttons: { type: "proceed" | "reject"; label: string }[];
  toolCalls?: { id: string; name: string; args: Record<string, unknown> }[];
};

export type SourceDocument = { documentId: string; name: string; chunk: number };

export type ExecutedStep = {
  nodeId: string;
  nodeType: string;
  label: string;
  status: "INPROGRESS" | "FINISHED" | "ERROR" | "STOPPED" | "TERMINATED" | "TIMEOUT" | "WAITING";
  input?: string;
  output?: string;
  branch?: string;
  state?: Record<string, string>;
  elapsedMs?: number;
  error?: string;
  sources?: SourceDocument[];
  usedTools?: string[];
  action?: PendingAction;
};

export type PredictionRequest = {
  flowId: string;
  /** The user's message. Not needed when sending humanInput. */
  question?: string;
  /** Conversation ID. Reuse it to continue a conversation; it is required with humanInput. */
  chatId?: string;
  /** sessionId always works; other keys only when the flow owner allows them. */
  overrideConfig?: { sessionId?: string; vars?: Record<string, string | number | boolean>; startState?: Record<string, string | number | boolean>; [param: string]: unknown };
  /** Send your own memory instead of the stored session. */
  history?: { role: "user" | "assistant"; content: string }[];
  /** Answers a run that paused for human input (the previous response had `action`). */
  humanInput?: HumanInput;
  /** Answers for a flow whose Start node takes a form, by field name. Send instead of `question`. */
  form?: Record<string, string | number | boolean>;
  /** Images and documents for this message. Build them with `fileUpload` or `imageUrl`. */
  uploads?: Upload[];
  signal?: AbortSignal;
};

/**
 * One attachment. `file`: an image (base64 data URL) for Agent and LLM nodes with "Accept image uploads" on.
 * `url`: an image at an https address. `file:full`: a document (base64 data URL) whose text is added to the
 * message; the flow must allow file uploads. At most 4 images and 5 files, 4 MB each, 8 MB in all.
 */
export type Upload = { type: "file" | "url" | "file:full"; name: string; mime: string; data: string };

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/** Makes an upload from file bytes. Images go to vision models; anything else is read into the prompt. */
export function fileUpload(name: string, bytes: Uint8Array | ArrayBuffer, mime = ""): Upload {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const type = IMAGE_TYPES.includes(mime) ? "file" : "file:full";
  return { type, name, mime, data: `data:${mime || "application/octet-stream"};base64,${toBase64(data)}` };
}

/** An image the model provider fetches from an https address. Google models need `fileUpload` instead. */
export function imageUrl(url: string, name = "image"): Upload {
  return { type: "url", name, mime: "", data: url };
}

export type PredictionResponse = {
  text: string;
  question: string;
  chatId: string;
  chatMessageId: string;
  sessionId: string;
  memoryType: string;
  executionId: string;
  agentFlowExecutedData: ExecutedStep[];
  sourceDocuments: SourceDocument[];
  usedTools: string[];
  /** Present when the run paused. Answer with createPrediction({ chatId, humanInput }). */
  action?: PendingAction;
  /** Suggested next questions, when the flow has follow-up prompts on. */
  followUpPrompts?: string[];
};

type Ids = { chatId: string; sessionId: string; executionId: string };

export type PredictionEvent =
  | { event: "start"; data: Ids & { flowId: string } }
  | { event: "token"; data: { token: string } }
  | { event: "agentFlowEvent"; data: ExecutedStep }
  | { event: "metadata"; data: Ids & { chatMessageId: string; question: string } }
  | { event: "sourceDocuments"; data: SourceDocument[] }
  | { event: "usedTools"; data: string[] }
  | { event: "action"; data: PendingAction }
  | { event: "followUpPrompts"; data: string[] }
  | { event: "agentFlowExecutedData"; data: ExecutedStep[] }
  | { event: "error"; data: { message: string; status: string } }
  | { event: "abort"; data: { message: string; status: string } }
  | { event: "end"; data: Partial<Ids> & { text?: string; action?: PendingAction } };

export type ChatMessageFilters = {
  chatId?: string;
  sessionId?: string;
  chatType?: "INTERNAL" | "EXTERNAL";
  feedbackType?: "THUMBS_UP" | "THUMBS_DOWN";
  startDate?: string;
  endDate?: string;
};

export type StoredChatMessage = {
  id: string;
  role: "userMessage" | "apiMessage";
  content: string;
  chatflowid: string;
  chatId: string;
  sessionId: string;
  chatType: "INTERNAL" | "EXTERNAL";
  createdDate: string;
  executionId?: string;
  feedback?: { rating: "THUMBS_UP" | "THUMBS_DOWN"; content?: string };
  fileUploads?: { type: string; name: string; mime: string; size: number }[];
  followUpPrompts?: string[];
  action?: PendingAction;
};

function queryString(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== "") params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export type ClientOptions = {
  /** Where Agent Creator runs, for example https://agents.example.com */
  baseUrl: string;
  /** The flow's API key, for key-protected flows. Keep it on a server. */
  apiKey?: string;
  /** Extra headers on every request. */
  headers?: Record<string, string>;
  /** A fetch implementation, for tests or older runtimes. */
  fetch?: typeof fetch;
};

/** Raised for any non-2xx response. `status` is the HTTP status; `body` is the parsed error body. */
export class AgentCreatorError extends Error {
  constructor(message: string, public readonly status: number, public readonly body?: unknown) {
    super(message);
    this.name = "AgentCreatorError";
  }
}

/** Parses a server-sent event stream into { event, data } objects. */
export async function* parseEventStream(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: unknown }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (frame: string) => {
    let event = "message";
    const data: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (!data.length) return undefined;
    try {
      return { event, data: JSON.parse(data.join("\n")) as unknown };
    } catch {
      return { event, data: data.join("\n") as unknown };
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n/g, "\n");
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const parsed = parse(frame);
        if (parsed) yield parsed;
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const parsed = parse(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

export class AgentCreatorClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly extraHeaders: Record<string, string>;
  private readonly fetcher: typeof fetch;

  constructor(options: ClientOptions) {
    if (!options?.baseUrl) throw new TypeError("AgentCreatorClient needs a baseUrl");
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.extraHeaders = options.headers ?? {};
    const fetcher = options.fetch ?? globalThis.fetch;
    if (!fetcher) throw new TypeError("No fetch implementation is available; pass one in options.fetch");
    this.fetcher = fetcher.bind(globalThis);
  }

  private headers(json: boolean): Record<string, string> {
    return {
      ...(json ? { "Content-Type": "application/json" } : {}),
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      ...this.extraHeaders,
    };
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const response = await this.fetcher(`${this.baseUrl}${path}`, init);
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      const message = typeof body === "object" && body !== null && "message" in body && typeof body.message === "string" ? body.message : `Request failed with HTTP ${response.status}`;
      throw new AgentCreatorError(message, response.status, body);
    }
    return response;
  }

  /**
   * Runs a flow. Resolves to the full answer, or, with `streaming: true`, to an async iterator of events
   * (token, agentFlowEvent, sourceDocuments, action, end and so on). HTTP errors reject the promise.
   */
  createPrediction(request: PredictionRequest & { streaming: true }): Promise<AsyncGenerator<PredictionEvent>>;
  createPrediction(request: PredictionRequest & { streaming?: false }): Promise<PredictionResponse>;
  async createPrediction(request: PredictionRequest & { streaming?: boolean }): Promise<PredictionResponse | AsyncGenerator<PredictionEvent>> {
    const { flowId, signal, streaming, ...rest } = request;
    if (!flowId) throw new TypeError("createPrediction needs a flowId");
    if (!rest.question && !rest.humanInput && !rest.form) throw new TypeError("createPrediction needs a question (or form answers), or humanInput to continue a paused run");
    if (rest.humanInput && !rest.chatId) throw new TypeError("humanInput needs the chatId of the paused run");
    const response = await this.request(`/api/v1/prediction/${encodeURIComponent(flowId)}`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify({ ...rest, streaming: Boolean(streaming) }),
      signal,
    });
    if (!streaming) return (await response.json()) as PredictionResponse;
    if (!response.body) throw new AgentCreatorError("The server returned an empty stream", response.status);
    const events = parseEventStream(response.body);
    return (async function* () {
      for await (const item of events) yield item as PredictionEvent;
    })();
  }

  /** Stops a chat's running flow and ends any run waiting for human input. */
  /**
   * Lists a flow's stored chat messages, newest first unless `order: "ASC"`. Needs the flow's API key.
   * Filters: chatId, sessionId, chatType, feedbackType, startDate and endDate (YYYY-MM-DD or ISO); limit up to 1000.
   */
  async listChatMessages(flowId: string, filters: ChatMessageFilters & { order?: "ASC" | "DESC"; limit?: number } = {}): Promise<StoredChatMessage[]> {
    const response = await this.request(`/api/v1/chatmessage/${encodeURIComponent(flowId)}${queryString(filters)}`, { method: "GET", headers: this.headers(false) });
    return (await response.json()) as StoredChatMessage[];
  }

  /** Deletes a flow's stored chat messages that match the filters (every message when there are none). */
  async deleteChatMessages(flowId: string, filters: ChatMessageFilters = {}): Promise<{ deleted: number }> {
    const response = await this.request(`/api/v1/chatmessage/${encodeURIComponent(flowId)}${queryString(filters)}`, { method: "DELETE", headers: this.headers(false) });
    return (await response.json()) as { deleted: number };
  }

  async abort(flowId: string, chatId: string): Promise<{ status: string; running: number; waiting: number }> {
    const response = await this.request(`/api/v1/chatmessage/abort/${encodeURIComponent(flowId)}/${encodeURIComponent(chatId)}`, { method: "PUT", headers: this.headers(false) });
    return response.json() as Promise<{ status: string; running: number; waiting: number }>;
  }

  /** Rates an answer. The flow must have chat feedback turned on. */
  async sendFeedback(input: { flowId: string; chatId: string; messageId: string; rating: "THUMBS_UP" | "THUMBS_DOWN"; content?: string }): Promise<unknown> {
    const response = await this.request(`/api/v1/feedback?flowId=${encodeURIComponent(input.flowId)}`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify({ chatflowid: input.flowId, chatId: input.chatId, messageId: input.messageId, rating: input.rating, content: input.content }),
    });
    return ((await response.json()) as { feedback: unknown }).feedback;
  }
}

/** Collects a streamed prediction into its final text, for callers that only want streaming for latency. */
export async function collectText(events: AsyncIterable<PredictionEvent>): Promise<{ text: string; action?: PendingAction }> {
  let text = "";
  let action: PendingAction | undefined;
  for await (const item of events) {
    if (item.event === "token") text += item.data.token;
    if (item.event === "action") action = item.data;
    if (item.event === "error") throw new AgentCreatorError(item.data.message, 500, item.data);
    if (item.event === "end" && !text && item.data.text) text = item.data.text;
  }
  return { text, ...(action ? { action } : {}) };
}
