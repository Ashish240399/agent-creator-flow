import "server-only";

// Runs a flow for one request: the prediction API, the widget and the MCP endpoint all come through here.
// It owns execution records, chat messages, pausing for human input, resuming, and abort requests.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { applyOverrides } from "@/lib/agentflow/flow-config";
import { runAgentflow, type AgentflowEvent, type ChatHistoryItem, type HumanInput, type NodeStatus, type PendingAction, type ResumeCheckpoint } from "@/lib/agentflow/engine";
import { generateFollowUps } from "@/lib/agentflow/follow-ups";
import { checkFormValues, formQuestion, formValuesSchema, FormError, startFormOf, type FormValues } from "@/lib/agentflow/start-form";
import type { FlowDefinition } from "@/lib/agentflow/types";
import { attachmentText, checkUploads, questionWithoutAttachments, uploadCapabilities, uploadsSchema, UploadError, type ChatImage, type UploadSummary } from "@/lib/agentflow/uploads";
import { buildRunTrace } from "@/lib/agentflow/analytics";
import { analyticsEnabled, inBackground, sendRunAnalytics } from "@/lib/server/analytics";
import { consumeUsage } from "@/lib/server/billing";
import { addChatMessage, loadSessionHistory } from "@/lib/server/chat-messages";
import { extractFileText, retrieveStoreChunks } from "@/lib/server/document-stores";
import { AppError } from "@/lib/server/errors";
import { checkpointExecution, claimWaitingExecution, finishExecution, isAbortRequested, pauseExecution, startExecution } from "@/lib/server/executions";
import type { FlowAccess } from "@/lib/server/flow-access";
import { prepareFlowRunResources } from "@/lib/server/flow-run-resources";
import { getFlow } from "@/lib/server/flows";
import { executeHttpNode } from "@/lib/server/http-node";
import { runSandboxedCode } from "@/lib/server/sandbox";

// Leave headroom under the 300 second function limit to close the stream cleanly.
export const RUN_TIMEOUT_MS = 280_000;
const ABORT_POLL_MS = 1_500;

export const humanInputSchema = z.object({
  type: z.enum(["proceed", "reject"]),
  feedback: z.string().trim().max(4000).optional(),
  /** Optional: the `action.id` being answered, so a stale answer is refused. */
  actionId: z.string().max(80).optional(),
});

export const predictionRequestSchema = z.object({
  question: z.string().trim().max(20_000).optional(),
  streaming: z.boolean().optional().default(false),
  chatId: z.string().max(160).optional(),
  // sessionId is always accepted; vars, startState and node parameters only when the flow owner allows them.
  overrideConfig: z
    .object({
      sessionId: z.string().max(160).optional(),
      startState: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      vars: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    })
    .catchall(z.unknown())
    .optional(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant", "userMessage", "apiMessage"]), content: z.string().max(20_000) }))
    .max(100)
    .optional(),
  /** Answers a run that paused for human input. Needs the chatId of that run. */
  humanInput: humanInputSchema.optional(),
  /** Images for vision models and documents read into the prompt. See src/lib/agentflow/uploads.ts. */
  uploads: uploadsSchema.optional(),
  /** Answers for a flow whose Start node takes a form, by field name. */
  form: formValuesSchema.optional(),
}).superRefine((value, context) => {
  if (value.humanInput && !value.chatId) context.addIssue({ code: "custom", path: ["chatId"], message: "Send the chatId of the paused run with humanInput" });
  if (value.humanInput && value.uploads?.length) context.addIssue({ code: "custom", path: ["uploads"], message: "Uploads can't be sent with humanInput" });
  if (!value.humanInput && !value.question && !value.form) context.addIssue({ code: "custom", path: ["question"], message: "Send a question" });
});

export type PredictionRequest = z.infer<typeof predictionRequestSchema>;

export type RunCallbacks = { onToken?: (token: string) => void; onEvent?: (event: AgentflowEvent) => void };

export type FlowRunOutcome = {
  text: string;
  question: string;
  chatId: string;
  chatMessageId: string;
  sessionId: string;
  executionId: string;
  executed: AgentflowEvent[];
  sourceDocuments: NonNullable<AgentflowEvent["sources"]>;
  usedTools: string[];
  /** Set when the run paused; answer it with humanInput on the next request for this chat. */
  action?: PendingAction;
  /** Suggested next questions, when the flow has follow-up prompts on. */
  followUpPrompts?: string[];
};

export type PreparedRun = {
  chatId: string;
  sessionId: string;
  executionId: string;
  run: (callbacks?: RunCallbacks) => Promise<FlowRunOutcome>;
};

// Runs started by this instance, so an abort request handled here stops them at once.
const localRuns = new Map<string, AbortController>();

export function abortLocalRuns(executionIds: string[]): void {
  for (const id of executionIds) localRuns.get(id)?.abort();
}

export function statusFromError(error: unknown): NodeStatus {
  if (error instanceof AppError && error.status === 504) return "TIMEOUT";
  if (error instanceof AppError && error.status === 499) return "STOPPED";
  return "ERROR";
}

export function safeErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  return "The flow could not be completed";
}

function normalizeHistory(history: NonNullable<PredictionRequest["history"]>): ChatHistoryItem[] {
  return history.map((item) => ({ role: item.role === "assistant" || item.role === "apiMessage" ? "assistant" : "user", content: item.content }));
}

type ReadUploads = { images: ChatImage[]; text: string; summaries: UploadSummary[] };

/** Checks uploads against what the flow accepts and reads the documents' text. */
async function readUploads(input: PredictionRequest, flowData: FlowDefinition, access: FlowAccess): Promise<ReadUploads> {
  if (!input.uploads?.length) return { images: [], text: "", summaries: [] };
  const capabilities = uploadCapabilities(flowData, access.config.fileUpload);
  try {
    const checked = checkUploads(input.uploads, capabilities);
    const files = [];
    for (const file of checked.files) {
      let text: string;
      try {
        text = await extractFileText(Buffer.from(file.base64, "base64"), file.name, file.mime);
      } catch (error) {
        throw new UploadError(`${file.name}: ${error instanceof AppError ? error.message : "the file could not be read"}`);
      }
      files.push({ name: file.name, text });
    }
    return { images: checked.images, text: attachmentText(files), summaries: checked.summaries };
  } catch (error) {
    if (error instanceof UploadError) throw new AppError(error.message, 400);
    throw error;
  }
}

function answerLabel(action: PendingAction | undefined, input: HumanInput): string {
  const button = action?.buttons.find((item) => item.type === input.type)?.label ?? (input.type === "proceed" ? "Proceed" : "Reject");
  return input.feedback ? `${button}: ${input.feedback}` : button;
}

/**
 * Validates the request and creates (or claims) the execution, so the caller can report its ID before the run
 * starts. Call `run` to execute it.
 */
export async function prepareFlowRun(access: FlowAccess, input: PredictionRequest, requestSignal?: AbortSignal): Promise<PreparedRun> {
  const { flow, workspaceId } = access;
  const flowId = flow.id;
  const chatType = access.internal ? "INTERNAL" as const : "EXTERNAL" as const;

  let flowData: FlowDefinition;
  let question: string;
  let chatId: string;
  let sessionId: string;
  let startState: Record<string, string> = {};
  let varOverrides: Record<string, string>;
  let history: ChatHistoryItem[];
  let executionId: string;
  let resume: ResumeCheckpoint | undefined;
  let userContent: string;
  let uploads: ReadUploads = { images: [], text: "", summaries: [] };
  let form: FormValues | undefined;

  if (input.humanInput) {
    // Continue a paused run with the flow exactly as it ran, even if it was edited since.
    const waiting = await claimWaitingExecution(workspaceId, flowId, input.chatId!, input.humanInput.actionId);
    flowData = waiting.resume.flowData;
    question = waiting.resume.question;
    varOverrides = waiting.resume.varOverrides;
    chatId = waiting.chatId;
    sessionId = waiting.sessionId;
    executionId = waiting.id;
    resume = waiting.resume.checkpoint;
    form = waiting.resume.form;
    history = await loadSessionHistory(workspaceId, flowId, sessionId);
    userContent = answerLabel(waiting.resume.checkpoint.action, input.humanInput);
  } else {
    // The owner's own session may override anything; outside callers only what the owner allowed.
    const overrides = applyOverrides(flow.flowData, input.overrideConfig, access.config, access.internal);
    flowData = overrides.flowData;
    uploads = await readUploads(input, flowData, access);
    const startForm = startFormOf(flowData);
    if (startForm) {
      // A form flow starts from its answers; they also become the question, so memory and history read well.
      if (!input.form) throw new AppError("This flow starts with a form. Send its answers as form.", 400);
      try {
        form = checkFormValues(startForm, input.form);
      } catch (error) {
        if (error instanceof FormError) throw new AppError(error.message, 400);
        throw error;
      }
      userContent = formQuestion(startForm, form) || input.question || "Form submitted";
    } else {
      if (!input.question) throw new AppError("Send a question", 400);
      userContent = input.question;
    }
    // Steps read documents' text as part of the question, also after a pause.
    question = userContent + uploads.text;
    varOverrides = overrides.vars;
    startState = overrides.startState;
    chatId = input.chatId || randomUUID();
    sessionId = input.overrideConfig?.sessionId || chatId;
    // Callers that manage memory themselves send history; otherwise use the stored session.
    history = input.history?.length ? normalizeHistory(input.history) : await loadSessionHistory(workspaceId, flowId, sessionId);
    // One message of the owner's monthly allowance; a resumed run is the same message and isn't counted again.
    await consumeUsage(workspaceId, "predictions");
    const execution = await startExecution({ workspaceId, agentflowId: flowId, sessionId, chatId, question: userContent, chatType });
    executionId = execution.id;
  }

  const base = { workspaceId, chatflowid: flowId, chatId, sessionId, chatType };

  // Sends the run to the flow's analytics providers after the response; never affects the run.
  const report = (details: { startedAt: Date; answer: string; status: string; executed: AgentflowEvent[]; error?: string }) => {
    if (!analyticsEnabled(access.config)) return;
    const trace = buildRunTrace({
      flowId,
      flowName: flow.name,
      executionId,
      chatId,
      sessionId,
      question: questionWithoutAttachments(question),
      categories: flow.categories,
      chatType,
      endedAt: new Date(),
      ...details,
    });
    inBackground(() => sendRunAnalytics(workspaceId, flowId, access.config, trace));
  };

  const run = async (callbacks: RunCallbacks = {}): Promise<FlowRunOutcome> => {
    const startedAt = new Date();
    const controller = new AbortController();
    localRuns.set(executionId, controller);
    const signal = requestSignal ? AbortSignal.any([requestSignal, controller.signal]) : controller.signal;
    // An abort request may be handled by another instance; it sets a flag this loop checks.
    const poll = setInterval(() => {
      void isAbortRequested(workspaceId, executionId).then((requested) => { if (requested) controller.abort(); }).catch(() => undefined);
    }, ABORT_POLL_MS);

    try {
      const resources = await prepareFlowRunResources(workspaceId, flowData);
      // Overridden variables must already exist in the workspace (PRD 8.2).
      const vars = { ...resources.vars };
      for (const [name, value] of Object.entries(varOverrides)) if (Object.hasOwn(resources.vars, name)) vars[name] = value;

      await addChatMessage({
        ...base,
        role: "userMessage",
        content: userContent,
        executionId,
        ...(uploads.summaries.length ? { fileUploads: uploads.summaries } : {}),
        ...(uploads.text ? { attachmentText: uploads.text } : {}),
      });

      const runCode = async (code: string, globals: Record<string, unknown>) => (await runSandboxedCode(code, globals)).output;

      const runNested = async (targetId: string, text: string, ancestry: string[]): Promise<string> => {
        if (ancestry.includes(targetId) || ancestry.length >= 4) throw new AppError("Subflow recursion limit reached", 400);
        const child = await getFlow(workspaceId, targetId);
        if (!child) throw new AppError("Selected subflow is unavailable", 400);
        const childResources = await prepareFlowRunResources(workspaceId, child.flowData);
        const result = await runAgentflow({
          flowId: targetId,
          flowData: child.flowData,
          question: text,
          chatId,
          sessionId,
          history: [],
          ...childResources,
          httpRequest: executeHttpNode,
          retrieveChunks: (storeIds, query, topK) => retrieveStoreChunks(workspaceId, storeIds, query, topK),
          executeFlow: (id, nestedText) => runNested(id, nestedText, [...ancestry, targetId]),
          runCode,
          signal,
          timeoutMs: RUN_TIMEOUT_MS,
        });
        if (result.action) throw new AppError("A subflow cannot pause for human input. Move the Human Input step into the main flow.", 400);
        return result.text;
      };

      const result = await runAgentflow({
        flowId,
        flowData,
        question,
        chatId,
        sessionId,
        history,
        startState,
        images: uploads.images,
        form,
        credentials: resources.credentials,
        vars,
        toolActions: resources.toolActions,
        httpRequest: executeHttpNode,
        retrieveChunks: (storeIds, query, topK) => retrieveStoreChunks(workspaceId, storeIds, query, topK),
        executeFlow: (id, text) => runNested(id, text, [flowId]),
        runCode,
        resume,
        humanInput: input.humanInput,
        signal,
        timeoutMs: RUN_TIMEOUT_MS,
        ...callbacks,
        onCheckpoint: (snapshot) => checkpointExecution(workspaceId, executionId, snapshot),
      });

      const followUp = access.config.followUpPrompts;
      const followUpPrompts = followUp?.enabled && !result.action && result.text.trim()
        ? await generateFollowUps({ flowData, nodeId: followUp.nodeId, instructions: followUp.instructions, credentials: resources.credentials, question: questionWithoutAttachments(question), answer: result.text, signal })
        : [];

      if (result.action && result.checkpoint) {
        await pauseExecution(workspaceId, executionId, result.action, { checkpoint: result.checkpoint, flowData, question, varOverrides, chatType, ...(form ? { form } : {}) });
      }
      const answer = await addChatMessage({
        ...base,
        role: "apiMessage",
        content: result.text,
        executionId,
        agentFlowExecutedData: result.executed,
        ...(result.action ? { action: result.action } : {}),
        ...(followUpPrompts.length ? { followUpPrompts } : {}),
      });
      report({ startedAt, answer: result.text, status: result.action ? "WAITING" : "FINISHED", executed: result.executed });
      return {
        text: result.text,
        question: questionWithoutAttachments(question),
        chatId,
        chatMessageId: answer.id,
        sessionId,
        executionId,
        executed: result.executed,
        sourceDocuments: result.executed.flatMap((event) => event.sources ?? []),
        usedTools: result.executed.flatMap((event) => event.usedTools ?? []),
        ...(result.action ? { action: result.action } : {}),
        ...(followUpPrompts.length ? { followUpPrompts } : {}),
      };
    } catch (error) {
      await finishExecution(workspaceId, executionId, statusFromError(error)).catch(() => undefined);
      report({ startedAt, answer: "", status: statusFromError(error), executed: [], error: safeErrorMessage(error) });
      throw error;
    } finally {
      clearInterval(poll);
      localRuns.delete(executionId);
    }
  };

  return { chatId, sessionId, executionId, run };
}
