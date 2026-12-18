import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { RunnableLambda } from "@langchain/core/runnables";
import { z } from "zod";
import { traceStep } from "../observability/langsmith";

const PUTER_CALL_TIMEOUT_MS = 20000;

function initPuterClient(authToken: string) {
  const bundlePath = path.join(
    process.cwd(),
    "node_modules",
    "@heyputer",
    "puter.js",
    "dist",
    "puter.cjs"
  );
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`Puter SDK bundle not found at ${bundlePath}`);
  }

  const goodContext: Record<string, any> = {
    PUTER_API_ORIGIN: (globalThis as any).PUTER_API_ORIGIN,
    PUTER_ORIGIN: (globalThis as any).PUTER_ORIGIN,
  };

  for (const name of Object.getOwnPropertyNames(globalThis)) {
    try {
      goodContext[name] = (globalThis as any)[name];
    } catch {
      // ignore inaccessible globals
    }
  }
  goodContext.globalThis = goodContext;

  const code = fs.readFileSync(bundlePath, "utf8");
  const context = vm.createContext(goodContext);
  vm.runInNewContext(code, context);
  goodContext.puter.setAuthToken(authToken);
  return goodContext.puter;
}

function normalizePuterMessages(input: any): Array<{ role: string; content: any }> {
  if (!Array.isArray(input)) {
    return [{ role: "user", content: String(input ?? "") }];
  }

  return input.map((m: any) => {
    let role = "user";
    if (typeof m?._getType === "function") {
      const t = m._getType();
      role = t === "human" ? "user" : t === "ai" ? "assistant" : t;
    } else if (m?.role) {
      role = m.role;
    }
    return {
      role,
      content: m?.content ?? "",
    };
  });
}

function extractResponseText(res: any): string {
  if (typeof res === "string") return res;
  const content = res?.message?.content ?? res?.text;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part: any) => part?.text || String(part)).join("\n");
  }
  return JSON.stringify(res ?? "");
}

function parseJsonResponse(text: string): unknown {
  const cleaned = text.replace(/```json\s*|\s*```/gi, "").trim();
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

export function createPuterChatRunner(puterToken: string, modelName = "gpt-4o-mini") {
  const tracedCall = traceStep(`puter-chat:${modelName}`, "llm", async (input: any) => {
    const puter = initPuterClient(puterToken);
    const messages = normalizePuterMessages(input);
    const res = await withTimeout(
      puter.ai.chat(messages, { model: modelName }),
      PUTER_CALL_TIMEOUT_MS,
      `puter:${modelName}`
    );
    return extractResponseText(res);
  });

  return RunnableLambda.from(async (input: any) => {
    try {
      return await tracedCall(input);
    } catch (err: any) {
      console.warn(`Puter chat failed [${modelName}]:`, err?.message || JSON.stringify(err));
      throw err;
    }
  });
}

export function createPuterStructuredRunner(
  schema: any,
  puterToken: string,
  modelName = "gpt-4o-mini"
) {
  const jsonSchema = (z as any).toJSONSchema ? (z as any).toJSONSchema(schema) : {};

  const tracedCall = traceStep(`puter-structured:${modelName}`, "llm", async (input: any) => {
    const puter = initPuterClient(puterToken);
    const baseMessages = normalizePuterMessages(input);
    const schemaInstruction = `CRITICAL: Respond with ONLY a valid JSON object (no markdown fences, no commentary) strictly matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;

    const messages = [
      { role: "system", content: schemaInstruction },
      ...baseMessages,
    ];

    const res = await withTimeout(
      puter.ai.chat(messages, { model: modelName }),
      PUTER_CALL_TIMEOUT_MS,
      `puter:${modelName}`
    );
    const text = extractResponseText(res);
    const parsed = parseJsonResponse(text);
    if (!parsed) {
      throw new Error(`Invalid JSON from Puter [${modelName}]: ${text.slice(0, 140)}`);
    }
    const validated = schema.safeParse(parsed);
    if (!validated.success) {
      throw new Error(`Schema validation failed for Puter [${modelName}]: ${validated.error.message}`);
    }
    return validated.data;
  });

  return RunnableLambda.from(async (input: any) => {
    try {
      return await tracedCall(input);
    } catch (err: any) {
      console.warn(`Puter structured call failed [${modelName}]:`, err?.message || JSON.stringify(err));
      throw err;
    }
  });
}
