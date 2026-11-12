import "server-only";

// LangChain chat models stay inside this module and the engine's model step; the rest of
// the engine and the API see plain JSON.

import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { AzureChatOpenAI, ChatOpenAI } from "@langchain/openai";
import { MODEL_PROVIDERS, modelProviderOf, type ModelProvider } from "@/lib/agentflow/credential-types";
import { AppError } from "@/lib/server/errors";
import { serverModelKeysAllowed } from "@/lib/server/model-keys";

export { serverModelKeysAllowed };

export type EngineCredential = { provider: string; apiKey: string; fields?: Record<string, string> };

export type ChatModelOptions = {
  config: Record<string, unknown>;
  credentials: Record<string, EngineCredential>;
  maxTokens: number;
};

function stringValue(config: Record<string, unknown>, key: string, fallback: string): string {
  const value = config[key];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

const DEFAULT_MODELS: Record<ModelProvider, string> = {
  openai: "gpt-6-luna",
  azureOpenai: "deployment",
  anthropic: "claude-sonnet-5-5",
  googleGenAI: "gemini-2.5-flash",
};

/** Picks the node's credential, checks it matches the provider, and falls back to the server key. */
function resolveKey(provider: ModelProvider, config: Record<string, unknown>, credentials: Record<string, EngineCredential>) {
  const credentialId = typeof config.credentialId === "string" ? config.credentialId : "";
  const credential = credentialId ? credentials[credentialId] : undefined;
  const label = MODEL_PROVIDERS.find((item) => item.id === provider)?.label ?? provider;
  if (credentialId && !credential) throw new AppError("The selected workspace credential is unavailable", 400);
  if (credential && credential.provider !== provider) throw new AppError(`This model node requires a ${label} credential`, 400);
  const envKey = MODEL_PROVIDERS.find((item) => item.id === provider)?.envKey;
  const apiKey = credential?.apiKey || (envKey && serverModelKeysAllowed() ? process.env[envKey]?.trim() : undefined);
  if (!apiKey) {
    throw new AppError(`Add your own ${label} API key in Credentials, then select it on this node`, 400);
  }
  return { apiKey, fields: credential?.fields ?? {} };
}

export function modelName(config: Record<string, unknown>): string {
  return stringValue(config, "model", DEFAULT_MODELS[modelProviderOf(config)]);
}

export function createChatModel({ config, credentials, maxTokens }: ChatModelOptions): BaseChatModel {
  const provider = modelProviderOf(config);
  const { apiKey, fields } = resolveKey(provider, config, credentials);
  const model = modelName(config);
  const tokens = Math.min(8192, Math.max(1, Math.round(maxTokens)));
  const temperature = typeof config.temperature === "number" && Number.isFinite(config.temperature) ? Math.min(2, Math.max(0, config.temperature)) : undefined;

  if (provider === "anthropic") {
    return new ChatAnthropic({ apiKey, model, maxTokens: tokens, streaming: true, ...(temperature !== undefined ? { temperature: Math.min(1, temperature) } : {}) });
  }
  if (provider === "googleGenAI") {
    return new ChatGoogleGenerativeAI({ apiKey, model, maxOutputTokens: tokens, streaming: true, ...(temperature !== undefined ? { temperature } : {}) });
  }
  if (provider === "azureOpenai") {
    if (!fields.instanceName || !fields.deploymentName || !fields.apiVersion) {
      throw new AppError("The Azure OpenAI credential needs an instance name, deployment name and API version", 400);
    }
    return new AzureChatOpenAI({
      azureOpenAIApiKey: apiKey,
      azureOpenAIApiInstanceName: fields.instanceName,
      azureOpenAIApiDeploymentName: fields.deploymentName,
      azureOpenAIApiVersion: fields.apiVersion,
      maxTokens: tokens,
      streaming: true,
      ...(temperature !== undefined ? { temperature } : {}),
    });
  }

  const reasoningValue = config.reasoningEffort;
  const reasoningEffort = reasoningValue === "medium" || reasoningValue === "high" ? reasoningValue : "low";
  return new ChatOpenAI({
    apiKey,
    model,
    maxTokens: tokens,
    streaming: true,
    useResponsesApi: true,
    reasoning: { effort: reasoningEffort },
  });
}
