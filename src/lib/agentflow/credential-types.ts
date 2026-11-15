// Shared by the credential UI, node settings and the server. No server-only imports here.

export type CredentialField = {
  name: string;
  label: string;
  /** Secret fields are never returned by the API; non-secret fields are shown when editing. */
  secret: boolean;
  optional?: boolean;
  placeholder?: string;
};

export type CredentialTypeDefinition = {
  label: string;
  /**
   * "model" credentials authenticate chat or embedding providers; "http" credentials authenticate HTTP nodes;
   * "analytics" credentials send run traces to Langfuse or LangSmith (Configuration > Analytics).
   */
  category: "model" | "http" | "analytics";
  fields: CredentialField[];
};

export const CREDENTIAL_TYPES = {
  openai: {
    label: "OpenAI",
    category: "model",
    fields: [{ name: "apiKey", label: "API key", secret: true, placeholder: "sk-…" }],
  },
  azureOpenai: {
    label: "Azure OpenAI",
    category: "model",
    fields: [
      { name: "apiKey", label: "API key", secret: true },
      { name: "instanceName", label: "Instance name", secret: false, placeholder: "my-resource" },
      { name: "deploymentName", label: "Deployment name", secret: false, placeholder: "gpt-deployment" },
      { name: "apiVersion", label: "API version", secret: false, placeholder: "2024-10-21" },
    ],
  },
  anthropic: {
    label: "Anthropic",
    category: "model",
    fields: [{ name: "apiKey", label: "API key", secret: true, placeholder: "sk-ant-…" }],
  },
  googleGenAI: {
    label: "Google Generative AI",
    category: "model",
    fields: [{ name: "apiKey", label: "API key", secret: true }],
  },
  httpBearer: {
    label: "HTTP bearer token",
    category: "http",
    fields: [{ name: "token", label: "Token", secret: true }],
  },
  httpBasic: {
    label: "HTTP basic auth",
    category: "http",
    fields: [
      { name: "username", label: "Username", secret: false },
      { name: "password", label: "Password", secret: true },
    ],
  },
  httpApiKey: {
    label: "HTTP API key header",
    category: "http",
    fields: [
      { name: "headerName", label: "Header name", secret: false, placeholder: "X-Api-Key" },
      { name: "apiKey", label: "API key", secret: true },
    ],
  },
  langfuse: {
    label: "Langfuse",
    category: "analytics",
    fields: [
      { name: "publicKey", label: "Public key", secret: false, placeholder: "pk-lf-…" },
      { name: "secretKey", label: "Secret key", secret: true, placeholder: "sk-lf-…" },
      { name: "baseUrl", label: "Host", secret: false, optional: true, placeholder: "https://cloud.langfuse.com" },
    ],
  },
  langsmith: {
    label: "LangSmith",
    category: "analytics",
    fields: [
      { name: "apiKey", label: "API key", secret: true, placeholder: "lsv2_…" },
      { name: "endpoint", label: "Endpoint", secret: false, optional: true, placeholder: "https://api.smith.langchain.com" },
    ],
  },
} as const satisfies Record<string, CredentialTypeDefinition>;

export type CredentialProvider = keyof typeof CREDENTIAL_TYPES;

export const CREDENTIAL_PROVIDERS = Object.keys(CREDENTIAL_TYPES) as CredentialProvider[];

export function isCredentialProvider(value: unknown): value is CredentialProvider {
  return typeof value === "string" && Object.hasOwn(CREDENTIAL_TYPES, value);
}

/** Chat model providers available on LLM, Agent and Condition Agent nodes. */
export type ModelProvider = "openai" | "azureOpenai" | "anthropic" | "googleGenAI";

export const MODEL_PROVIDERS: { id: ModelProvider; label: string; envKey?: string }[] = [
  { id: "openai", label: "OpenAI", envKey: "OPENAI_API_KEY" },
  { id: "azureOpenai", label: "Azure OpenAI" },
  { id: "anthropic", label: "Anthropic", envKey: "ANTHROPIC_API_KEY" },
  { id: "googleGenAI", label: "Google Generative AI", envKey: "GOOGLE_API_KEY" },
];

/** Suggested model names per provider. Any other name can be typed in the node settings. */
export const MODEL_CATALOG: Record<ModelProvider, { value: string; label: string }[]> = {
  openai: [
    { value: "gpt-6-luna", label: "GPT-6 Luna" },
    { value: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
    { value: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
  ],
  azureOpenai: [{ value: "deployment", label: "Use the credential's deployment" }],
  anthropic: [
    { value: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { value: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  ],
  googleGenAI: [
    { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
    { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
  ],
};

export function modelProviderOf(config: Record<string, unknown>): ModelProvider {
  const value = config.provider;
  return value === "azureOpenai" || value === "anthropic" || value === "googleGenAI" ? value : "openai";
}

export const HTTP_CREDENTIAL_PROVIDERS: CredentialProvider[] = ["httpBearer", "httpBasic", "httpApiKey"];

/** Where a flow's run traces can be sent. */
export type AnalyticsProvider = "langfuse" | "langsmith";
export const ANALYTICS_PROVIDERS: AnalyticsProvider[] = ["langfuse", "langsmith"];
