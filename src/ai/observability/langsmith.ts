import { traceable } from "langsmith/traceable";

export interface LangSmithConfig {
  enabled: boolean;
  project: string;
  endpoint: string;
}

/**
 * Normalizes LangSmith / LangChain v2 environment variables once at startup so
 * both LangChain.js auto-tracing and manual `traceable` spans emit to the same project.
 */
export function configureLangSmith(): LangSmithConfig {
  const apiKey = (
    process.env.LANGSMITH_API_KEY ||
    process.env.LANGCHAIN_API_KEY ||
    ""
  ).trim();

  const tracingFlag = (
    process.env.LANGSMITH_TRACING ||
    process.env.LANGCHAIN_TRACING_V2 ||
    ""
  )
    .trim()
    .toLowerCase();

  const enabled = Boolean(apiKey) && tracingFlag !== "false";
  const project = (
    process.env.LANGSMITH_PROJECT ||
    process.env.LANGCHAIN_PROJECT ||
    "flipkart-genie"
  ).trim();
  const endpoint = (
    process.env.LANGSMITH_ENDPOINT ||
    process.env.LANGCHAIN_ENDPOINT ||
    "https://api.smith.langchain.com"
  ).trim();

  if (enabled) {
    process.env.LANGSMITH_TRACING = "true";
    process.env.LANGCHAIN_TRACING_V2 = "true";
    process.env.LANGSMITH_API_KEY = apiKey;
    process.env.LANGCHAIN_API_KEY = apiKey;
    process.env.LANGSMITH_PROJECT = project;
    process.env.LANGCHAIN_PROJECT = project;
    process.env.LANGSMITH_ENDPOINT = endpoint;
    if (!process.env.LANGCHAIN_CALLBACKS_BACKGROUND) {
      // Flush synchronously on serverless platforms (Vercel/Render), async locally
      process.env.LANGCHAIN_CALLBACKS_BACKGROUND = process.env.VERCEL ? "false" : "true";
    }
  }

  return { enabled, project, endpoint };
}

export function traceStep<Args extends any[], Result>(
  name: string,
  runType: "chain" | "llm" | "retriever" | "tool",
  fn: (...args: Args) => Promise<Result>
): (...args: Args) => Promise<Result> {
  configureLangSmith();
  const wrapped = traceable(fn as any, { name, run_type: runType }) as (
    ...args: Args
  ) => Promise<Result>;
  return (...args: Args) => wrapped(...args);
}
