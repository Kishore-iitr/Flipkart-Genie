import { ChatOpenAI } from "@langchain/openai";
import { ChatOllama } from "@langchain/ollama";
import { RunnableLambda } from "@langchain/core/runnables";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const MODEL_CALL_TIMEOUT_MS = 20000;

// Primary: OpenRouter's zero-cost Free Models Auto-Router ("openrouter/free"),
// followed by verified fast tool-capable :free fallbacks (super-vl supports images too).
const FREE_ROUTER_CHAIN = [
  "openrouter/free",
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "scaledown/toolcall:free",
  "google/gemma-4-26b-a4b-it:free",
];

function resolveOpenRouterApiKey(providedApiKey?: string): string | undefined {
  const provided = providedApiKey?.trim();
  if (provided) return provided;
  const envKey = process.env.OPENROUTER_API_KEY?.trim();
  return envKey || undefined;
}

function createOpenRouterModel(modelName: string, apiKey: string) {
  return new ChatOpenAI({
    apiKey,
    openAIApiKey: apiKey,
    configuration: {
      baseURL: OPENROUTER_BASE_URL,
      defaultHeaders: {
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "Flipkart Genie",
      },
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

function createValidatedStructuredRunner(modelName: string, apiKey: string, schema: any) {
  const structured = createOpenRouterModel(modelName, apiKey).withStructuredOutput(schema, {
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
      console.warn(`OpenRouter structured call failed [${modelName}]:`, err?.message || err);
      throw err;
    }
  });
}

export async function getLLM(providedApiKey?: string, fallback = false) {
  const apiKey = resolveOpenRouterApiKey(providedApiKey);
  const useOpenRouter = process.env.USE_OPENROUTER === "true" || !!apiKey;

  if (useOpenRouter && apiKey) {
    const models = FREE_ROUTER_CHAIN.map((modelName) =>
      createOpenRouterModel(modelName, apiKey)
    );
    return models[0].withFallbacks({ fallbacks: models.slice(1) });
  }

  return createOllamaFallback();
}

export async function getStructuredLLM(schema: any, providedApiKey?: string, fallback = false) {
  const apiKey = resolveOpenRouterApiKey(providedApiKey);
  const useOpenRouter = process.env.USE_OPENROUTER === "true" || !!apiKey;

  if (useOpenRouter && apiKey) {
    const runners = FREE_ROUTER_CHAIN.map((modelName) =>
      createValidatedStructuredRunner(modelName, apiKey, schema)
    );
    return runners[0].withFallbacks({ fallbacks: runners.slice(1) });
  }

  const model = new ChatOllama({
    model: "mistral:latest",
    temperature: 0,
    format: "json",
  });
  return model.withStructuredOutput(schema);
}
