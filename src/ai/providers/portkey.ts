import { ChatOpenAI } from "@langchain/openai";
import { ChatOllama } from "@langchain/ollama";
import { RunnableLambda } from "@langchain/core/runnables";
import { createHeaders } from "portkey-ai";
import { createPuterChatRunner, createPuterStructuredRunner } from "./puter";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const PORTKEY_CLOUD_URL = "https://api.portkey.ai/v1";
const DEFAULT_LOCAL_PORTKEY_URL = "http://127.0.0.1:8787/v1";
const MODEL_CALL_TIMEOUT_MS = 20000;
const GATEWAY_HEALTH_TTL_MS = 15000;

const PUTER_MODELS = ["gpt-4o-mini", "gpt-5-nano"];

// Zero-cost OpenRouter Free Auto-Router first, followed by fast tool/vision :free fallbacks.
const FREE_ROUTER_CHAIN = [
  "openrouter/free",
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "scaledown/toolcall:free",
  "google/gemma-4-26b-a4b-it:free",
];

let cachedLocalGatewayHealth: { ok: boolean; checkedAt: number } | null = null;

function resolveOpenRouterApiKey(providedApiKey?: string): string | undefined {
  const provided = providedApiKey?.trim();
  if (provided) return provided;
  const envKey = process.env.OPENROUTER_API_KEY?.trim();
  return envKey || undefined;
}

function resolvePuterToken(providedPuterToken?: string): string | undefined {
  const provided = providedPuterToken?.trim();
  if (provided) return provided;
  if (process.env.USE_PUTER === "true") {
    const envToken = process.env.PUTER_API_KEY?.trim();
    return envToken || undefined;
  }
  return undefined;
}

function resolvePortkeyEndpoint(): { baseURL: string; portkeyApiKey?: string; isLocal: boolean } {
  const portkeyApiKey = process.env.PORTKEY_API_KEY?.trim() || undefined;
  const customGatewayUrl = process.env.PORTKEY_GATEWAY_URL?.trim();

  if (customGatewayUrl) {
    return {
      baseURL: customGatewayUrl.endsWith("/v1") ? customGatewayUrl : `${customGatewayUrl.replace(/\/$/, "")}/v1`,
      portkeyApiKey,
      isLocal: customGatewayUrl.includes("127.0.0.1") || customGatewayUrl.includes("localhost"),
    };
  }

  if (portkeyApiKey) {
    return { baseURL: PORTKEY_CLOUD_URL, portkeyApiKey, isLocal: false };
  }

  return { baseURL: DEFAULT_LOCAL_PORTKEY_URL, isLocal: true };
}

async function isPortkeyGatewayReachable(): Promise<{ enabled: boolean; baseURL: string; portkeyApiKey?: string }> {
  if (process.env.USE_PORTKEY === "false") {
    return { enabled: false, baseURL: OPENROUTER_BASE_URL };
  }

  const endpoint = resolvePortkeyEndpoint();
  if (!endpoint.isLocal) {
    return { enabled: true, baseURL: endpoint.baseURL, portkeyApiKey: endpoint.portkeyApiKey };
  }

  const now = Date.now();
  if (cachedLocalGatewayHealth && now - cachedLocalGatewayHealth.checkedAt < GATEWAY_HEALTH_TTL_MS) {
    return {
      enabled: cachedLocalGatewayHealth.ok,
      baseURL: cachedLocalGatewayHealth.ok ? endpoint.baseURL : OPENROUTER_BASE_URL,
    };
  }

  try {
    const rootUrl = endpoint.baseURL.replace(/\/v1$/, "/");
    const res = await fetch(rootUrl, { signal: AbortSignal.timeout(500) });
    const ok = res.status > 0;
    cachedLocalGatewayHealth = { ok, checkedAt: now };
    return { enabled: ok, baseURL: ok ? endpoint.baseURL : OPENROUTER_BASE_URL };
  } catch {
    cachedLocalGatewayHealth = { ok: false, checkedAt: now };
    return { enabled: false, baseURL: OPENROUTER_BASE_URL };
  }
}

function buildPortkeyHeaders(
  modelName: string,
  openrouterApiKey: string,
  portkeyApiKey?: string
): Record<string, string> {
  const gatewayConfig = {
    strategy: { mode: "fallback" },
    retry: {
      attempts: 2,
      on_status_codes: [429, 500, 502, 503, 504],
    },
    targets: [
      {
        provider: "openrouter",
        api_key: openrouterApiKey,
        override_params: { model: modelName },
      },
      {
        provider: "openrouter",
        api_key: openrouterApiKey,
        override_params: { model: "nvidia/nemotron-3.5-lightning:free" },
      },
    ],
  };

  const headers = createHeaders({
    ...(portkeyApiKey ? { apiKey: portkeyApiKey } : {}),
    config: JSON.stringify(gatewayConfig),
  });

  return {
    ...headers,
    "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    "X-Title": "Flipkart Genie",
  };
}

function createGatewayChatModel(
  modelName: string,
  openrouterApiKey: string,
  gateway: { enabled: boolean; baseURL: string; portkeyApiKey?: string }
) {
  const defaultHeaders: Record<string, string> = gateway.enabled
    ? buildPortkeyHeaders(modelName, openrouterApiKey, gateway.portkeyApiKey)
    : {
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "Flipkart Genie",
      };

  return new ChatOpenAI({
    apiKey: openrouterApiKey,
    openAIApiKey: openrouterApiKey,
    configuration: {
      baseURL: gateway.enabled ? gateway.baseURL : OPENROUTER_BASE_URL,
      defaultHeaders,
    },
    modelName,
    temperature: 0,
    maxTokens: 4096,
    maxRetries: 0,
    timeout: MODEL_CALL_TIMEOUT_MS,
  });
}

function createOllamaFallback() {
  return new ChatOllama({
    model: "mistral:latest",
    temperature: 0,
  });
}

function extractJsonFromRawContent(raw: unknown): unknown {
  const content = (raw as { content?: unknown })?.content;
  if (typeof content !== "string" || !content.trim()) return null;
  const cleaned = content.replace(/```json\s*|\s*```/gi, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function createValidatedStructuredRunner(
  modelName: string,
  openrouterApiKey: string,
  schema: any,
  gateway: { enabled: boolean; baseURL: string; portkeyApiKey?: string }
) {
  const structured = createGatewayChatModel(modelName, openrouterApiKey, gateway).withStructuredOutput(schema, {
    method: "functionCalling",
    includeRaw: true,
  });

  return RunnableLambda.from(async (input: any) => {
    try {
      const res: any = await withTimeout(
        structured.invoke(input),
        MODEL_CALL_TIMEOUT_MS,
        modelName
      );
      const candidate = res?.parsed ?? extractJsonFromRawContent(res?.raw);
      if (!candidate) {
        throw new Error(`Empty structured output from ${modelName}`);
      }
      const validated = schema.safeParse(candidate);
      if (!validated.success) {
        throw new Error(`Schema validation failed for ${modelName}: ${validated.error.message}`);
      }
      return validated.data;
    } catch (err: any) {
      const via = gateway.enabled ? "Portkey->OpenRouter" : "OpenRouter";
      console.warn(`${via} structured call failed [${modelName}]:`, err?.message || err);
      throw err;
    }
  });
}

export async function getGatewayLLM(providedApiKey?: string, providedPuterToken?: string) {
  const puterToken = resolvePuterToken(providedPuterToken);
  const apiKey = resolveOpenRouterApiKey(providedApiKey);
  const useOpenRouter = process.env.USE_OPENROUTER === "true" || !!apiKey;

  const chain: any[] = [];

  if (puterToken) {
    chain.push(...PUTER_MODELS.map((m) => createPuterChatRunner(puterToken, m)));
  }

  if (useOpenRouter && apiKey) {
    const gateway = await isPortkeyGatewayReachable();
    chain.push(...FREE_ROUTER_CHAIN.map((m) => createGatewayChatModel(m, apiKey, gateway)));
  }

  if (chain.length > 0) {
    return chain.length === 1 ? chain[0] : chain[0].withFallbacks({ fallbacks: chain.slice(1) });
  }

  return createOllamaFallback();
}

export async function getGatewayStructuredLLM(
  schema: any,
  providedApiKey?: string,
  providedPuterToken?: string
) {
  const puterToken = resolvePuterToken(providedPuterToken);
  const apiKey = resolveOpenRouterApiKey(providedApiKey);
  const useOpenRouter = process.env.USE_OPENROUTER === "true" || !!apiKey;

  const chain: any[] = [];

  if (puterToken) {
    chain.push(...PUTER_MODELS.map((m) => createPuterStructuredRunner(schema, puterToken, m)));
  }

  if (useOpenRouter && apiKey) {
    const gateway = await isPortkeyGatewayReachable();
    chain.push(
      ...FREE_ROUTER_CHAIN.map((m) =>
        createValidatedStructuredRunner(m, apiKey, schema, gateway)
      )
    );
  }

  if (chain.length > 0) {
    return chain.length === 1 ? chain[0] : chain[0].withFallbacks({ fallbacks: chain.slice(1) });
  }

  const model = new ChatOllama({
    model: "mistral:latest",
    temperature: 0,
    format: "json",
  });
  return model.withStructuredOutput(schema);
}
